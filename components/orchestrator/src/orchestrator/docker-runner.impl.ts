/**
 * @fileoverview Shell-out импл `DockerRunnerPort`. Зовёт `docker` CLI
 * через `child_process.execFile` (без shell-инъекции через `exec`).
 *
 * Зачем CLI, а не dockerode/socket: orchestrator деплоится в
 * tenant-окружении, где доступ к docker.sock даётся compose-mount'ом;
 * CLI работает с тем же сокетом и не тянет лишних зависимостей.
 *
 * Все вызовы получают аргументы массивом — нет конкатенации с
 * пользовательским вводом, командной инъекции нет.
 */
import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DockerRunnerPort } from './ports';

const execFileAsync = promisify(execFile);
const DOCKER_TIMEOUT_MS = 120_000;
// Крупный образ приложения через Nexus может тянуться дольше 2 минут.
const DOCKER_PULL_TIMEOUT_MS = 600_000;

/**
 * Хост registry из OCI image ref: `registry.host/scope/name:tag` →
 * `registry.host`. Если первый сегмент не похож на хост (нет `.`/`:`),
 * ref указывает на Docker Hub — логиниться в наш catalog-контур бессмысленно.
 */
export function registryHostOf(imageRef: string): string | null {
  const first = imageRef.split('/')[0] ?? '';
  return first.includes('.') || first.includes(':') ? first : null;
}

/** Параметры `docker run` контейнера приложения. */
export interface RunContainerOptions {
  imageRef: string;
  name: string;
  network?: string;
  env?: Record<string, string>;
  labels?: Record<string, string>;
  memoryMb?: number;
  cpus?: number;
  mounts?: Array<{ source: string; target: string }>;
  command?: string[];
  user?: string;
  workdir?: string;
}

/** Аргументы `docker run` контейнера приложения — массивом, без оболочки. */
export function dockerRunArgs(opts: RunContainerOptions): string[] {
  const args = ['run', '-d', '--restart', 'unless-stopped', '--name', opts.name];
  // Приложение — чужой код на узле кооператива: привилегий сверх обычного
  // процесса оно не получает. Пределы памяти и процессора ставятся, только
  // если узел их задал. Режим разработки ограничения не снимает.
  args.push('--security-opt', 'no-new-privileges', '--cap-drop', 'ALL');
  if (opts.memoryMb !== undefined) {
    // Своп равен памяти: предел не обходится выгрузкой на диск.
    args.push('--memory', `${opts.memoryMb}m`, '--memory-swap', `${opts.memoryMb}m`);
  }
  if (opts.cpus !== undefined) args.push('--cpus', String(opts.cpus));
  if (opts.network) {
    args.push('--network', opts.network);
  }
  for (const [key, value] of Object.entries(opts.env ?? {})) {
    args.push('-e', `${key}=${value}`);
  }
  for (const [key, value] of Object.entries(opts.labels ?? {})) {
    args.push('--label', `${key}=${value}`);
  }
  // Режим разработки: исходники разработчика вместо собранного кода образа.
  for (const mount of opts.mounts ?? []) {
    args.push('--mount', `type=bind,source=${mount.source},target=${mount.target}`);
  }
  if (opts.user) args.push('--user', opts.user);
  if (opts.workdir) args.push('--workdir', opts.workdir);
  args.push(opts.imageRef);
  if (opts.command && opts.command.length > 0) args.push(...opts.command);
  return args;
}

/** Отказ docker «контейнера или объекта с таким именем нет». */
export function isNoSuchContainer(e: unknown): boolean {
  return /no such (container|object)/i.test(e instanceof Error ? e.message : String(e));
}

@Injectable()
export class ShellDockerRunner implements DockerRunnerPort {
  private readonly logger = new Logger(ShellDockerRunner.name);

  async pullImage(opts: { imageRef: string; username: string; password: string }): Promise<void> {
    /*
     * Авторизация — через изолированный DOCKER_CONFIG (временный каталог),
     * чтобы не трогать host-level ~/.docker/config.json. `docker login`
     * кладёт туда Basic-credentials; на pull docker получает 401 +
     * WWW-Authenticate от registry (catalog-delivery), идёт в его token endpoint
     * с этими credentials и дальше пуллит с Bearer'ом — стандартный
     * OCI Distribution token flow.
     */
    const host = registryHostOf(opts.imageRef);
    if (host === null) {
      throw new Error(`docker pull: imageRef '${opts.imageRef}' без явного registry-хоста не поддерживается`);
    }
    const configDir = await mkdtemp(join(tmpdir(), 'orch-docker-'));
    try {
      this.logger.log(`docker login ${host} + pull ${opts.imageRef}`);
      await this.run(
        'docker',
        ['login', host, '--username', opts.username, '--password-stdin'],
        { DOCKER_CONFIG: configDir },
        opts.password,
      );
      await this.run('docker', ['pull', opts.imageRef], { DOCKER_CONFIG: configDir }, undefined, DOCKER_PULL_TIMEOUT_MS);
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }

  async composeUp(opts: { composeFile: string; serviceName: string }): Promise<void> {
    this.logger.log(`docker compose -f ${opts.composeFile} up -d ${opts.serviceName}`);
    await this.run('docker', [
      'compose',
      '-f',
      opts.composeFile,
      'up',
      '-d',
      opts.serviceName,
    ]);
  }

  async runContainer(opts: RunContainerOptions): Promise<void> {
    // Замещаем существующий контейнер с тем же именем: это и retry после
    // падения, и обновление версии одним и тем же путём.
    await this.removeContainer(opts.name);
    this.logger.log(`docker run -d --name ${opts.name} ${opts.imageRef}${opts.mounts?.length ? ' (исходники разработчика)' : ''}`);
    await this.run('docker', dockerRunArgs(opts));
  }

  async removeContainer(name: string): Promise<void> {
    try {
      await this.run('docker', ['rm', '-f', name]);
    } catch (e) {
      // Контейнера нет — нормальное состояние первого запуска. Прочий отказ
      // (демон недоступен, контейнер занят) — сбой: до 05.12.2026 он
      // проглатывался, журнал писал «контейнер снят», а приложение работало
      // без подписки (487-56, находка О7).
      if (isNoSuchContainer(e)) return;
      throw e;
    }
  }

  async stopContainer(name: string): Promise<void> {
    try {
      // restart unless-stopped: остановленный руками контейнер docker не
      // поднимает ни сам, ни после перезапуска демона.
      await this.run('docker', ['stop', name]);
    } catch (e) {
      // Контейнера нет — выключать нечего. Прочий отказ docker (демон
      // недоступен, контейнер занят) — сбой: молчаливое проглатывание
      // оставляло приложение работающим при отметке «выключено» (487-56, О7).
      if (isNoSuchContainer(e)) return;
      throw e;
    }
  }

  async startContainer(name: string): Promise<void> {
    await this.run('docker', ['start', name]);
  }

  async renameContainer(name: string, newName: string): Promise<void> {
    await this.run('docker', ['rename', name, newName]);
  }

  async listLabelValues(
    label: string,
    options: { runningOnly?: boolean; having?: Record<string, string> } = {},
  ): Promise<string[]> {
    try {
      // Без `-a` docker показывает работающие и перезапускаемые контейнеры.
      const scope = options.runningOnly === true ? [] : ['-a'];
      const { stdout } = await execFileAsync(
        'docker',
        [
          'ps',
          ...scope,
          '--filter',
          `label=${label}`,
          ...Object.entries(options.having ?? {}).flatMap(([key, value]) => ['--filter', `label=${key}=${value}`]),
          '--format',
          `{{.Label "${label}"}}`,
        ],
        { timeout: DOCKER_TIMEOUT_MS },
      );
      return stdout.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    } catch (e) {
      this.logger.warn(`docker ps по метке ${label} не удался: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  }

  async containerState(name: string): Promise<{ running: boolean; imageRef: string; networks: string[] } | null> {
    try {
      const { stdout } = await execFileAsync(
        'docker',
        ['inspect', '--format', '{{.State.Running}}|{{.Config.Image}}|{{range $name, $_ := .NetworkSettings.Networks}}{{$name}},{{end}}', name],
        { timeout: DOCKER_TIMEOUT_MS },
      );
      const [running, imageRef, networks] = stdout.trim().split('|');
      return {
        running: running === 'true',
        imageRef: imageRef ?? '',
        networks: (networks ?? '').split(',').filter((network) => network.length > 0),
      };
    } catch (e) {
      // docker inspect падает, когда контейнера нет — это и есть ответ.
      if (!isNoSuchContainer(e)) {
        this.logger.warn(`docker inspect ${name} не удался: ${e instanceof Error ? e.message : String(e)}`);
      }
      return null;
    }
  }

  async composeDown(opts: { composeFile: string; serviceName: string }): Promise<void> {
    this.logger.log(`docker compose -f ${opts.composeFile} rm -fsv ${opts.serviceName}`);
    await this.run('docker', [
      'compose',
      '-f',
      opts.composeFile,
      'rm',
      '-fsv',
      opts.serviceName,
    ]);
  }

  private async run(
    cmd: string,
    args: string[],
    extraEnv: NodeJS.ProcessEnv = {},
    stdin?: string,
    timeoutMs: number = DOCKER_TIMEOUT_MS,
  ): Promise<void> {
    try {
      const promise = execFileAsync(cmd, args, {
        timeout: timeoutMs,
        env: { ...process.env, ...extraEnv },
      });
      if (stdin !== undefined && promise.child.stdin) {
        promise.child.stdin.write(stdin);
        promise.child.stdin.end();
      }
      const { stdout, stderr } = await promise;
      if (stdout) this.logger.debug(stdout.trim());
      if (stderr) this.logger.debug(stderr.trim());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`docker ${args[0] ?? ''} failed: ${msg}`);
    }
  }
}
