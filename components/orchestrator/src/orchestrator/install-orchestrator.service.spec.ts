/**
 * @fileoverview Юнит-тесты install-pipeline'а. Все внешние зависимости
 * (docker/health/OCI) подменены ин-мемори моками; SubgraphRegistryService
 * подменяется fake'ом с in-memory map'ой.
 *
 * Что покрываем (Story 10.4):
 *  1. happy path с imageRef: OCI token → docker pull → compose up → healthy → registry.
 *  2. happy path без imageRef (core-subgraph-style): только healthcheck + registry.
 *  3. healthcheck timeout → failed + rollback composeDown.
 *  4. OCI token error без jwt → failed без shell-вызовов.
 *  5. docker pull error → failed на этапе docker-pull.
 *  6. registry write error → failed + rollback composeDown.
 */
import {
  devFrontendContainerName,
  extensionContainerName,
  InstallOrchestratorService,
  InstallExtensionInput,
} from './install-orchestrator.service';
import {
  AppConsentRequiredError,
  AppDatabasePort,
  AppEventsPort,
  AppGrantsPort,
  DockerRunnerPort,
  HealthOutcome,
  HealthProbePort,
  OciTokenClientPort,
} from './ports';
import { SubgraphRegistryService } from '../gateway/subgraph-registry.service';
import type { StoppedAppsPort } from './stopped-apps.store';
import type { RunContainerOptions } from './docker-runner.impl';
import { InstallProgressService } from './install-progress';

class FakeDockerRunner implements DockerRunnerPort {
  pulls: Array<{ imageRef: string; username: string; password: string }> = [];
  ups: Array<{ composeFile: string; serviceName: string }> = [];
  downs: Array<{ composeFile: string; serviceName: string }> = [];
  pullError?: Error;
  upError?: Error;
  async pullImage(opts: { imageRef: string; username: string; password: string }): Promise<void> {
    this.pulls.push(opts);
    if (this.pullError) throw this.pullError;
  }
  async composeUp(opts: { composeFile: string; serviceName: string }): Promise<void> {
    this.ups.push(opts);
    if (this.upError) throw this.upError;
  }
  async composeDown(opts: { composeFile: string; serviceName: string }): Promise<void> {
    this.downs.push(opts);
  }
  runs: RunContainerOptions[] = [];
  removed: string[] = [];
  runError?: Error;
  /** Что «уже стоит» на узле: имя контейнера → состояние. */
  states = new Map<string, { running: boolean; imageRef: string; networks?: string[] }>();
  labelValues: string[] = [];
  async runContainer(opts: RunContainerOptions): Promise<void> {
    this.runs.push(opts);
    if (this.runError) throw this.runError;
  }
  removeError?: Error;
  async removeContainer(name: string): Promise<void> {
    if (this.removeError) throw this.removeError;
    this.removed.push(name);
  }
  stoppedContainers: string[] = [];
  startedContainers: string[] = [];
  async stopContainer(name: string): Promise<void> {
    this.stoppedContainers.push(name);
  }
  async startContainer(name: string): Promise<void> {
    this.startedContainers.push(name);
  }
  renamed: Array<{ from: string; to: string }> = [];
  async renameContainer(name: string, newName: string): Promise<void> {
    this.renamed.push({ from: name, to: newName });
    const state = this.states.get(name);
    if (state) {
      this.states.delete(name);
      this.states.set(newName, state);
    }
  }
  async containerState(name: string): Promise<{ running: boolean; imageRef: string; networks?: string[] } | null> {
    return this.states.get(name) ?? null;
  }
  async listLabelValues(): Promise<string[]> {
    return this.labelValues;
  }
}

class FakeHealthProbe implements HealthProbePort {
  outcome: HealthOutcome = { ok: true, elapsedMs: 100 };
  calls: Array<{ url: string; timeoutMs: number }> = [];
  async waitUntilHealthy(opts: { url: string; timeoutMs: number }): Promise<HealthOutcome> {
    this.calls.push(opts);
    return this.outcome;
  }
}

class FakeOciTokenClient implements OciTokenClientPort {
  calls: Array<{ packageId: string; coopname: string; jwt: string }> = [];
  token = 'fake-bearer-token';
  error?: Error;
  async issueToken(opts: { packageId: string; coopname: string; jwt: string }): Promise<string> {
    this.calls.push(opts);
    if (this.error) throw this.error;
    return this.token;
  }
}

class FakeRegistryService {
  upserts: Array<{ packageId: string; version: string; url: string }> = [];
  healthSets: Array<{ packageId: string; healthStatus: string }> = [];
  upsertError?: Error;
  async upsert(packageId: string, version: string, url: string): Promise<void> {
    this.upserts.push({ packageId, version, url });
    if (this.upsertError) throw this.upsertError;
  }
  async setHealthStatus(packageId: string, healthStatus: string): Promise<void> {
    this.healthSets.push({ packageId, healthStatus });
  }
  deactivated: string[] = [];
  async deactivate(packageId: string): Promise<void> {
    this.deactivated.push(packageId);
  }
  activated: string[] = [];
  async activate(packageId: string): Promise<void> {
    this.activated.push(packageId);
  }
  removed: string[] = [];
  async remove(packageId: string): Promise<void> {
    this.removed.push(packageId);
  }
  installed: Array<{ packageId: string; version: string; active: boolean }> = [];
  async listInstalled(): Promise<Array<{ packageId: string; version: string; active: boolean }>> {
    return this.installed;
  }
}

/** Выключенные приложения в памяти (487-42). */
class FakeStoppedApps implements StoppedAppsPort {
  ids = new Set<string>();
  async list(): Promise<string[]> {
    return [...this.ids];
  }
  async add(packageId: string): Promise<void> {
    this.ids.add(packageId);
  }
  async remove(packageId: string): Promise<void> {
    this.ids.delete(packageId);
  }
}

/** Заявки приложений в ядре: что выдано и что стёрто. */
class FakeAppGrants implements AppGrantsPort {
  readonly coreUrl = 'http://coopback:2998';
  issued: Array<{ packageId: string; version: string; ports: string[]; chainActions: string[] }> = [];
  revoked: string[] = [];
  issueError?: Error;
  async issue(opts: { packageId: string; version: string; ports: string[]; chainActions: string[] }): Promise<string> {
    if (this.issueError) throw this.issueError;
    this.issued.push(opts);
    return `apt_token_${this.issued.length}`;
  }
  async revoke(packageId: string): Promise<void> {
    this.revoked.push(packageId);
  }
  committed: string[] = [];
  rolledBack: string[] = [];
  async commit(packageId: string): Promise<void> {
    this.committed.push(packageId);
  }
  async rollback(packageId: string): Promise<void> {
    this.rolledBack.push(packageId);
  }
}

/** Выдача баз приложений: для каких пакетов выдан адрес. */
class FakeAppDatabase implements AppDatabasePort {
  ensured: string[] = [];
  ensureError?: Error;
  async ensure(packageId: string): Promise<string> {
    if (this.ensureError) throw this.ensureError;
    this.ensured.push(packageId);
    return `postgres://ext_role:pw@postgres:5432/ext_${this.ensured.length}`;
  }
}

/** Роли Redis приложений: кому и на какие темы выдан доступ к шине. */
class FakeAppEvents implements AppEventsPort {
  ensured: Array<{ packageId: string; topics: string[] }> = [];
  revoked: string[] = [];
  ensureError?: Error;
  async ensure(packageId: string, topics: string[]): Promise<Record<string, string>> {
    if (this.ensureError) throw this.ensureError;
    this.ensured.push({ packageId, topics });
    return { EVENTS_REDIS_URL: 'redis://ext_role:pw@apps-redis:6379', EVENTS_STREAM_PREFIX: 'bus:voskhod:', EVENTS_TOPICS: topics.join(',') };
  }
  async revoke(packageId: string): Promise<void> {
    this.revoked.push(packageId);
  }
}

const buildHarness = (
  withGrants = false,
  withDatabases = false,
  withEvents = false,
): {
  service: InstallOrchestratorService;
  docker: FakeDockerRunner;
  health: FakeHealthProbe;
  oci: FakeOciTokenClient;
  registry: FakeRegistryService;
  grants: FakeAppGrants;
  databases: FakeAppDatabase;
  appEvents: FakeAppEvents;
} => {
  const docker = new FakeDockerRunner();
  const health = new FakeHealthProbe();
  const oci = new FakeOciTokenClient();
  const registry = new FakeRegistryService();
  const grants = new FakeAppGrants();
  const databases = new FakeAppDatabase();
  const appEvents = new FakeAppEvents();
  const service = new InstallOrchestratorService(
    docker,
    health,
    oci,
    registry as unknown as SubgraphRegistryService,
    withGrants ? grants : undefined,
    withDatabases ? databases : undefined,
    withEvents ? appEvents : undefined,
  );
  return { service, docker, health, oci, registry, grants, databases, appEvents };
};

const baseInput: InstallExtensionInput = {
  packageId: '@coopenomics/chatcoop',
  version: '1.0.0',
  url: 'http://chatcoop:3000/graphql',
};

describe('InstallOrchestratorService', () => {
  it('happy path c imageRef: OCI → pull → up → healthy → registry', async () => {
    const h = buildHarness();
    const result = await h.service.install({
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      composeFile: '/etc/orchestrator/extensions.yaml',
      composeService: 'chatcoop',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
    });

    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return; // narrowing
    expect(result.packageId).toBe(baseInput.packageId);
    expect(result.healthAfterMs).toBe(100);

    expect(h.oci.calls).toEqual([
      { packageId: baseInput.packageId, coopname: 'voskhod', jwt: 'jwt-of-voskhod' },
    ]);
    expect(h.docker.pulls).toEqual([
      {
        imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
        username: 'voskhod',
        password: 'jwt-of-voskhod',
      },
    ]);
    expect(h.docker.ups).toEqual([
      { composeFile: '/etc/orchestrator/extensions.yaml', serviceName: 'chatcoop' },
    ]);
    expect(h.health.calls).toEqual([
      { url: 'http://chatcoop:3000/_health', timeoutMs: 60_000 },
    ]);
    expect(h.registry.upserts).toEqual([
      { packageId: baseInput.packageId, version: baseInput.version, url: baseInput.url },
    ]);
    expect(h.registry.healthSets).toEqual([
      { packageId: baseInput.packageId, healthStatus: 'ok' },
    ]);
    expect(h.docker.downs).toEqual([]);
  });

  it('happy path без imageRef — только healthcheck и registry (core-style)', async () => {
    const h = buildHarness();
    const result = await h.service.install(baseInput);
    expect(result.status).toBe('applied');
    expect(h.oci.calls).toEqual([]);
    expect(h.docker.pulls).toEqual([]);
    expect(h.docker.ups).toEqual([]);
    expect(h.health.calls.length).toBe(1);
    expect(h.registry.upserts.length).toBe(1);
  });

  it('healthcheck timeout → failed + rollback composeDown', async () => {
    const h = buildHarness();
    h.health.outcome = { ok: false, reason: 'timeout', lastError: 'no response' };
    const result = await h.service.install({
      ...baseInput,
      composeFile: '/etc/orchestrator/extensions.yaml',
      composeService: 'chatcoop',
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.reason).toBe('healthcheck');
    expect(result.error).toContain('timeout');
    expect(h.docker.downs).toEqual([
      { composeFile: '/etc/orchestrator/extensions.yaml', serviceName: 'chatcoop' },
    ]);
    expect(h.registry.upserts).toEqual([]);
  });

  it('imageRef без cooperativeJwt/coopname → failed: oci-token, без shell-вызовов', async () => {
    const h = buildHarness();
    const result = await h.service.install({ ...baseInput, imageRef: 'reg.local/img:1.0.0' });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.reason).toBe('oci-token');
    expect(h.oci.calls).toEqual([]);
    expect(h.docker.pulls).toEqual([]);
  });

  it('docker pull error → failed: docker-pull', async () => {
    const h = buildHarness();
    h.docker.pullError = new Error('docker pull failed: unauthorized');
    const result = await h.service.install({
      ...baseInput,
      imageRef: 'reg.local/img:1.0.0',
      cooperativeJwt: 'jwt',
      coopname: 'voskhod',
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.reason).toBe('docker-pull');
    expect(result.error).toContain('docker pull failed');
    expect(h.health.calls).toEqual([]);
    expect(h.registry.upserts).toEqual([]);
  });

  it('registry upsert error → failed: registry-write + rollback composeDown', async () => {
    const h = buildHarness();
    h.registry.upsertError = new Error('postgres unavailable');
    const result = await h.service.install({
      ...baseInput,
      composeFile: '/etc/orchestrator/extensions.yaml',
      composeService: 'chatcoop',
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.reason).toBe('registry-write');
    expect(h.docker.downs).toEqual([
      { composeFile: '/etc/orchestrator/extensions.yaml', serviceName: 'chatcoop' },
    ]);
  });

  it('healthcheckTimeoutMs из input пробрасывается в HealthProbe', async () => {
    const h = buildHarness();
    await h.service.install({ ...baseInput, healthcheckTimeoutMs: 5_000 });
    expect(h.health.calls).toEqual([{ url: 'http://chatcoop:3000/_health', timeoutMs: 5_000 }]);
  });

  it('containerName без compose → docker run + rollback removeContainer при provале healthcheck', async () => {
    const h = buildHarness();
    const input = {
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
      containerName: 'ext-chatcoop',
      containerNetwork: 'mono-net',
      containerEnv: { SUBGRAPH_PORT: '3001' },
    };
    const ok = await h.service.install(input);
    expect(ok.status).toBe('applied');
    expect(h.docker.runs).toEqual([
      {
        imageRef: input.imageRef,
        name: 'ext-chatcoop',
        network: 'mono-net',
        env: { SUBGRAPH_PORT: '3001' },
        labels: { 'coop.extension.package': '@coopenomics/chatcoop' },
        // Пределов по умолчанию нет: узел задаёт их переменными после замера.
        memoryMb: undefined,
        cpus: undefined,
      },
    ]);

    const h2 = buildHarness();
    h2.health.outcome = { ok: false, reason: 'timeout' };
    const failed = await h2.service.install(input);
    expect(failed.status).toBe('failed');
    expect(h2.docker.removed).toEqual(['ext-chatcoop']);
  });

  // Установку вызывает и первый опрос после перезапуска оркестратора. До
  // 25.11.2026 каждый его перезапуск пересоздавал контейнеры всех приложений
  // узла: они простаивали и теряли состояние в памяти.
  describe('контейнер приложения уже стоит на узле', () => {
    const input = {
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
      containerName: 'ext-chatcoop',
    };

    it('break: работает на том же образе → docker run не зовётся, здоровье и реестр проверяются', async () => {
      const h = buildHarness();
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: input.imageRef });
      const result = await h.service.install(input);
      expect(result.status).toBe('applied');
      expect(h.docker.runs).toEqual([]);
      expect(h.docker.removed).toEqual([]);
      expect(h.health.calls).toHaveLength(1);
      expect(h.registry.upserts).toHaveLength(1);
    });

    it('side: работает на другом образе (вышла новая версия) → контейнер заменяется', async () => {
      const h = buildHarness();
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: 'registry.local/coopenomics/chatcoop:0.9.0' });
      await h.service.install(input);
      expect(h.docker.runs.map((r) => r.imageRef)).toEqual([input.imageRef]);
    });

    it('side: контейнер есть, но остановлен → запускается заново', async () => {
      const h = buildHarness();
      h.docker.states.set('ext-chatcoop', { running: false, imageRef: input.imageRef });
      await h.service.install(input);
      expect(h.docker.runs).toHaveLength(1);
    });
  });

  // До 05.12.2026 обновление сначала удаляло работающий контейнер: новая
  // версия, не прошедшая проверку здоровья, оставляла кооператив без
  // приложения, а ключ ядра прежней версии к этому моменту был уже затёрт (487-54).
  describe('обновление без потери работающей версии', () => {
    const input = {
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
      containerName: 'ext-chatcoop',
    };
    const old = 'registry.local/coopenomics/chatcoop:0.9.0';

    it('happy: [apps.update.happy.02] новая версия встала — прежняя ждала под именем -prev и снята после проверки, заявка в ядре подтверждена', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: old });
      const result = await h.service.install(input);
      expect(result.status).toBe('applied');
      expect(h.docker.stoppedContainers).toEqual(['ext-chatcoop']);
      expect(h.docker.renamed).toEqual([{ from: 'ext-chatcoop', to: 'ext-chatcoop-prev' }]);
      expect(h.docker.runs.map((r) => r.name)).toEqual(['ext-chatcoop']);
      expect(h.docker.removed).not.toContain('ext-chatcoop');
      expect(h.docker.removed[h.docker.removed.length - 1]).toBe('ext-chatcoop-prev');
      expect(h.grants.committed).toEqual([input.packageId]);
      expect(h.grants.rolledBack).toEqual([]);
    });

    it('break: [apps.update.break.02] новая версия не прошла проверку здоровья — её контейнер снят, прежняя вернулась под своё имя и запущена, заявка откатена', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: old });
      h.health.outcome = { ok: false, reason: 'timeout' };
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'healthcheck' }));
      expect(h.docker.removed).toContain('ext-chatcoop');
      expect(h.docker.renamed).toEqual([
        { from: 'ext-chatcoop', to: 'ext-chatcoop-prev' },
        { from: 'ext-chatcoop-prev', to: 'ext-chatcoop' },
      ]);
      expect(h.docker.startedContainers).toEqual(['ext-chatcoop']);
      expect(h.grants.rolledBack).toEqual([input.packageId]);
      expect(h.grants.committed).toEqual([]);
      expect(h.registry.upserts).toEqual([]);
    });

    it('break: [apps.update.break.03] docker run новой версии отказал — прежняя версия возвращена', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: old });
      h.docker.runError = new Error('docker: no space left on device');
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'compose-up' }));
      expect(h.docker.renamed[1]).toEqual({ from: 'ext-chatcoop-prev', to: 'ext-chatcoop' });
      expect(h.docker.startedContainers).toEqual(['ext-chatcoop']);
      expect(h.grants.rolledBack).toEqual([input.packageId]);
    });

    it('side: [apps.update.side.02] прежняя версия была выключена председателем — при возврате она не запускается', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: false, imageRef: old });
      h.health.outcome = { ok: false, reason: 'timeout' };
      await h.service.install(input);
      expect(h.docker.renamed[1]).toEqual({ from: 'ext-chatcoop-prev', to: 'ext-chatcoop' });
      expect(h.docker.startedContainers).toEqual([]);
    });

    it('break: [apps.update.break.04] подготовка окружения отказала до запуска — прежний контейнер не тронут, заявка откатена', async () => {
      const h = buildHarness(true, true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: old });
      h.databases.ensureError = new Error('permission denied to create role');
      const result = await h.service.install({ ...input, database: true });
      expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'database' }));
      expect(h.docker.renamed).toEqual([]);
      expect(h.docker.stoppedContainers).toEqual([]);
      expect(h.grants.rolledBack).toEqual([input.packageId]);
    });
  });

  // 487-56, находки О9, О11 (05.12.2026).
  describe('очередь действий на пакет и скачивание образа', () => {
    const input = {
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
      containerName: 'ext-chatcoop',
    };

    it('happy: [apps.lifecycle.happy.02] «Выключить» во время установки ждёт её конца — контейнер останавливается после запуска, а не до', async () => {
      const h = buildHarness();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      h.health.waitUntilHealthy = async (opts) => {
        h.health.calls.push(opts);
        await gate;
        return { ok: true, elapsedMs: 1 };
      };
      const installing = h.service.install(input);
      const stopping = h.service.stop(input.packageId);
      await new Promise((r) => setImmediate(r));
      expect(h.docker.runs).toHaveLength(1);
      expect(h.docker.stoppedContainers).toEqual([]);
      release();
      await installing;
      await stopping;
      expect(h.docker.stoppedContainers).toEqual(['ext-chatcoop']);
      expect(h.registry.deactivated).toEqual([input.packageId]);
    });

    it('side: [apps.lifecycle.side.02] очередь одна на пакет — установка другого пакета не ждёт', async () => {
      const h = buildHarness();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      h.health.waitUntilHealthy = async (opts) => {
        h.health.calls.push(opts);
        if (opts.url.includes('chatcoop')) await gate;
        return { ok: true, elapsedMs: 1 };
      };
      const slow = h.service.install(input);
      const other = await h.service.install({ ...baseInput, packageId: '@voskhod/greetings', url: 'http://greetings:3000/graphql' });
      expect(other.status).toBe('applied');
      release();
      await slow;
    });

    it('break: [apps.lifecycle.break.02] неудача одного действия не останавливает очередь пакета', async () => {
      const h = buildHarness();
      h.docker.removeError = new Error('docker rm failed: daemon busy');
      await expect(h.service.uninstall(input.packageId)).rejects.toThrow('daemon busy');
      h.docker.removeError = undefined;
      await expect(h.service.stop(input.packageId)).resolves.toBeUndefined();
      expect(h.docker.stoppedContainers).toEqual(['ext-chatcoop']);
    });

    it('happy: [apps.lifecycle.happy.03] контейнер работает на нужном образе — образ не скачивается и токен каталога не запрашивается', async () => {
      const h = buildHarness();
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: input.imageRef });
      h.oci.error = new Error('каталог недоступен');
      const result = await h.service.install(input);
      expect(result.status).toBe('applied');
      expect(h.docker.pulls).toEqual([]);
      expect(h.oci.calls).toEqual([]);
    });

    it('side: [apps.lifecycle.side.03] образ другой либо контейнер остановлен — образ скачивается', async () => {
      const h = buildHarness();
      h.docker.states.set('ext-chatcoop', { running: false, imageRef: input.imageRef });
      await h.service.install(input);
      expect(h.docker.pulls).toHaveLength(1);
    });
  });

  // До 25.11.2026 снятие только выключало запись реестра: контейнер
  // отписавшегося приложения работал дальше и держал память узла.
  describe('uninstall', () => {
    // До 05.12.2026 снятие только выключало строку реестра: ядро признак
    // active не читает, и приложение без своего стола числилось
    // установленным после отписки (487-56, находка О5).
    it('happy: [apps.lifecycle.happy.01] снятие — схема снята со шлюза, контейнер снят, строка реестра удалена', async () => {
      const h = buildHarness();
      await h.service.uninstall('@voskhod/exampleapp');
      expect(h.registry.deactivated).toEqual(['@voskhod/exampleapp']);
      expect(h.docker.removed).toEqual(['ext-exampleapp']);
      expect(h.registry.removed).toEqual(['@voskhod/exampleapp']);
    });

    // До 05.12.2026 любой отказ docker rm проглатывался: журнал писал
    // «контейнер снят», приложение работало без подписки (находка О7).
    it('break: [apps.lifecycle.break.01] docker отказал в снятии — исключение, строка реестра и заявка остаются до повтора', async () => {
      const h = buildHarness(true);
      h.docker.removeError = new Error('docker rm failed: Cannot connect to the Docker daemon');
      await expect(h.service.uninstall('@voskhod/exampleapp')).rejects.toThrow('Docker daemon');
      expect(h.registry.removed).toEqual([]);
      expect(h.grants.revoked).toEqual([]);
    });

    it('side: имя контейнера при снятии совпадает с именем при установке', () => {
      expect(extensionContainerName('@voskhod/exampleapp')).toBe('ext-exampleapp');
      // Символы вне [a-zA-Z0-9_.-] заменяются дефисом: имя годится для docker.
      expect(extensionContainerName('@coop/стол заказов')).toBe(`ext-${'-'.repeat(12)}`);
      expect(extensionContainerName('plain')).toBe('ext-plain');
    });

    // Имя контейнера одно на docker машины: два узла на одной машине (связка
    // стендов 26.11.2026) с именем ext-exampleapp отбирали контейнер друг у друга.
    it('side: кооператив узла входит в имя — у двух узлов одной машины имена разные', () => {
      expect(extensionContainerName('@voskhod/exampleapp', 'partner1')).toBe('ext-partner1-exampleapp');
      expect(extensionContainerName('@voskhod/exampleapp', 'voskhod')).toBe('ext-voskhod-exampleapp');
      expect(extensionContainerName('@voskhod/exampleapp', '')).toBe('ext-exampleapp');
    });

    it('happy: installedPackages отдаёт пакеты по метке контейнеров', async () => {
      const h = buildHarness();
      h.docker.labelValues = ['@voskhod/exampleapp'];
      expect(await h.service.installedPackages()).toEqual(['@voskhod/exampleapp']);
    });

    // Находка О8: приложение без контейнера (только стол) после отписки за
    // время простоя оркестратора не снималось.
    it('side: [apps.lifecycle.side.01] installedPackages — контейнеры и строки реестра без повторов', async () => {
      const h = buildHarness();
      h.docker.labelValues = ['@voskhod/exampleapp'];
      h.registry.installed = [
        { packageId: '@voskhod/exampleapp', version: '1.0.0', active: true },
        { packageId: '@voskhod/settingsonly', version: '0.1.0', active: false },
      ];
      expect(await h.service.installedPackages()).toEqual(['@voskhod/exampleapp', '@voskhod/settingsonly']);
    });
  });

  // Приложение обращается к ядру по сети со своим токеном (487-17). Секрет
  // ядра в контейнер не передаётся; токен выдаётся вместе с новым контейнером.
  describe('заявка приложения на порты ядра', () => {
    const input = {
      ...baseInput,
      imageRef: 'registry.local/coopenomics/chatcoop:1.0.0',
      cooperativeJwt: 'jwt-of-voskhod',
      coopname: 'voskhod',
      containerName: 'ext-chatcoop',
      containerEnv: { SUBGRAPH_PORT: '3001', COOPNAME: 'voskhod' },
      corePorts: { ports: ['document'], chainActions: ['soviet::createagenda'] },
    };

    it('happy: новый контейнер получает адрес ядра и токен приложения; заявка несёт порты и действия из манифеста', async () => {
      const h = buildHarness(true);
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: true }));
      expect(h.grants.issued).toEqual([
        { packageId: '@coopenomics/chatcoop', version: '1.0.0', ports: ['document'], chainActions: ['soviet::createagenda'] },
      ]);
      expect(h.docker.runs[0]?.env).toEqual({
        SUBGRAPH_PORT: '3001',
        COOPNAME: 'voskhod',
        CORE_PORTS_URL: 'http://coopback:2998',
        CORE_PORTS_TOKEN: 'apt_token_1',
      });
      expect(h.docker.runs[0]?.env).not.toHaveProperty('JWT_SECRET');
    });

    it('break: работающий контейнер оставлен — заявка не перевыпускается, иначе его токен перестал бы действовать', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: input.imageRef });
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: false }));
      expect(h.grants.issued).toEqual([]);
      expect(h.docker.runs).toEqual([]);
    });

    // 487-37: узел перевёл приложения в закрытую сеть.
    it('happy: контейнер запущен вне сети приложений узла — пересоздаётся в ней с новым ключом', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: input.imageRef, networks: ['mono_default'] });
      const result = await h.service.install({ ...input, containerNetwork: 'mono_apps' });
      expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: true }));
      expect(h.docker.runs[0]).toEqual(expect.objectContaining({ network: 'mono_apps' }));
      expect(h.grants.issued).toHaveLength(1);
    });

    it('side: контейнер уже в сети приложений узла — оставлен, ключ не перевыпущен', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: input.imageRef, networks: ['mono_apps'] });
      const result = await h.service.install({ ...input, containerNetwork: 'mono_apps' });
      expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: false }));
      expect(h.docker.runs).toEqual([]);
      expect(h.grants.issued).toEqual([]);
    });

    it('side: манифест портов не заявляет — заявка пустая, токен всё равно выдан (опознание приложения)', async () => {
      const h = buildHarness(true);
      await h.service.install({ ...input, corePorts: undefined });
      expect(h.grants.issued).toEqual([{ packageId: '@coopenomics/chatcoop', version: '1.0.0', ports: [], chainActions: [] }]);
    });

    it('side: ядро не завело заявку — установка не удалась, контейнер без токена не запускается', async () => {
      const h = buildHarness(true);
      h.grants.issueError = new Error('ядро не завело заявку: HTTP 503');
      const result = await h.service.install(input);
      expect(result.status).toBe('failed');
      expect(h.docker.runs).toEqual([]);
    });

    // 487-37: ключ выдаётся только в пределах согласия председателя.
    it('break: версия просит права сверх согласия — исход consent-required, контейнер не запускается', async () => {
      const h = buildHarness(true);
      h.grants.issueError = new AppConsentRequiredError('@coopenomics/chatcoop');
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'consent-required' }));
      expect(h.docker.runs).toEqual([]);
    });

    it('break: обновление без согласия на новые права — прежний контейнер не снят и не заменён', async () => {
      const h = buildHarness(true);
      h.docker.states.set('ext-chatcoop', { running: true, imageRef: 'registry.local/coopenomics/chatcoop:0.9.0' });
      h.grants.issueError = new AppConsentRequiredError('@coopenomics/chatcoop');
      const result = await h.service.install(input);
      expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'consent-required' }));
      expect(h.docker.runs).toEqual([]);
      expect(h.docker.removed).toEqual([]);
      expect(h.grants.revoked).toEqual([]);
    });

    it('side: узел без секрета сервиса (заявок нет) — контейнер ставится без доступа к портам ядра', async () => {
      const h = buildHarness(false);
      await h.service.install(input);
      expect(h.docker.runs[0]?.env).toEqual({ SUBGRAPH_PORT: '3001', COOPNAME: 'voskhod' });
    });

    it('side: узел задал пределы переменными — контейнер получает их; без переменных пределов нет', async () => {
      process.env.EXTENSION_MEMORY_MB = '512';
      process.env.EXTENSION_CPUS = '2';
      try {
        const h = buildHarness(true);
        await h.service.install(input);
        expect(h.docker.runs[0]).toEqual(expect.objectContaining({ memoryMb: 512, cpus: 2 }));
      } finally {
        delete process.env.EXTENSION_MEMORY_MB;
        delete process.env.EXTENSION_CPUS;
      }
      const free = buildHarness(true);
      await free.service.install(input);
      expect(free.docker.runs[0]?.memoryMb).toBeUndefined();
      expect(free.docker.runs[0]?.cpus).toBeUndefined();
    });

    it('happy: снятие приложения стирает его заявку', async () => {
      const h = buildHarness(true);
      await h.service.uninstall('@coopenomics/chatcoop');
      expect(h.docker.removed).toEqual(['ext-chatcoop']);
      expect(h.grants.revoked).toEqual(['@coopenomics/chatcoop']);
    });
  });
});

// Своя база приложения (487-42): адрес выдаётся вместе с новым контейнером.
describe('InstallOrchestratorService — база приложения', () => {
  const input: InstallExtensionInput = {
    ...baseInput,
    imageRef: 'registry.local/voskhod/greetings:1.0.0',
    cooperativeJwt: 'jwt-of-voskhod',
    coopname: 'voskhod',
    containerName: 'ext-voskhod-greetings',
    containerEnv: { SUBGRAPH_PORT: '3011', COOPNAME: 'voskhod' },
    database: true,
  };

  it('happy: пакет запрашивает базу — новый контейнер получает DATABASE_URL своей базы', async () => {
    const h = buildHarness(true, true);
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: true }));
    expect(h.databases.ensured).toEqual(['@coopenomics/chatcoop']);
    expect(h.docker.runs[0]?.env?.DATABASE_URL).toBe('postgres://ext_role:pw@postgres:5432/ext_1');
  });

  it('side: пакет базу не запрашивает — DATABASE_URL нет, выдача баз не вызывается', async () => {
    const h = buildHarness(true, true);
    await h.service.install({ ...input, database: undefined });
    expect(h.databases.ensured).toEqual([]);
    expect(h.docker.runs[0]?.env).not.toHaveProperty('DATABASE_URL');
  });

  it('break: работающий контейнер оставлен — база не перевыдаётся', async () => {
    const h = buildHarness(true, true);
    h.docker.states.set('ext-voskhod-greetings', { running: true, imageRef: input.imageRef as string });
    await h.service.install(input);
    expect(h.databases.ensured).toEqual([]);
    expect(h.docker.runs).toEqual([]);
  });

  it('break: узел баз не выдаёт (нет SERVER_SECRET) — установка отказывает до запуска контейнера', async () => {
    const h = buildHarness(true, false);
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'database' }));
    expect(h.docker.runs).toEqual([]);
  });

  it('break: PostgreSQL отказал — установка отказывает с причиной database, контейнер не запущен', async () => {
    const h = buildHarness(true, true);
    h.databases.ensureError = new Error('permission denied to create role');
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'database', error: 'permission denied to create role' }));
    expect(h.docker.runs).toEqual([]);
  });
});

// Шина событий узла (487-42): темы стоят в заявке портов (`events.<тема>`).
describe('InstallOrchestratorService — шина событий', () => {
  const input: InstallExtensionInput = {
    ...baseInput,
    imageRef: 'registry.local/voskhod/greetings:1.0.0',
    cooperativeJwt: 'jwt-of-voskhod',
    coopname: 'voskhod',
    containerName: 'ext-voskhod-greetings',
    containerEnv: { SUBGRAPH_PORT: '3011', COOPNAME: 'voskhod' },
    corePorts: { ports: ['account', 'events.core'], chainActions: [] },
  };

  it('happy: заявка с темой шины — новый контейнер получает адрес Redis со своей ролью, префикс потоков и темы', async () => {
    const h = buildHarness(true, false, true);
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'applied', containerReplaced: true }));
    expect(h.appEvents.ensured).toEqual([{ packageId: '@coopenomics/chatcoop', topics: ['core'] }]);
    expect(h.docker.runs[0]?.env).toEqual(
      expect.objectContaining({ EVENTS_REDIS_URL: 'redis://ext_role:pw@apps-redis:6379', EVENTS_STREAM_PREFIX: 'bus:voskhod:', EVENTS_TOPICS: 'core' }),
    );
    // Заявка в ядро несёт темы вместе с портами: согласие председателя общее.
    expect(h.grants.issued[0].ports).toEqual(['account', 'events.core']);
  });

  it('side: заявка без тем шины — роль Redis не заводится, переменных шины нет', async () => {
    const h = buildHarness(true, false, true);
    await h.service.install({ ...input, corePorts: { ports: ['account'], chainActions: [] } });
    expect(h.appEvents.ensured).toEqual([]);
    expect(h.docker.runs[0]?.env).not.toHaveProperty('EVENTS_REDIS_URL');
  });

  it('break: ядро отказало в ключе (нет согласия) — роль шины не заводится', async () => {
    const h = buildHarness(true, false, true);
    h.grants.issueError = new AppConsentRequiredError('@coopenomics/chatcoop');
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'consent-required' }));
    expect(h.appEvents.ensured).toEqual([]);
  });

  it('break: узел без доступа к Redis шины либо Redis отказал — установка отказывает с причиной events до запуска контейнера', async () => {
    const off = buildHarness(true, false, false);
    expect(await off.service.install(input)).toEqual(expect.objectContaining({ status: 'failed', reason: 'events' }));
    expect(off.docker.runs).toEqual([]);

    const down = buildHarness(true, false, true);
    down.appEvents.ensureError = new Error('NOPERM');
    expect(await down.service.install(input)).toEqual(expect.objectContaining({ status: 'failed', reason: 'events', error: 'NOPERM' }));
    expect(down.docker.runs).toEqual([]);
  });

  it('happy: работающий контейнер оставлен — роль подтверждается, а после перезапуска Redis выдаётся заново по расписанию', async () => {
    const h = buildHarness(true, false, true);
    h.docker.states.set('ext-voskhod-greetings', { running: true, imageRef: input.imageRef as string });
    await h.service.install(input);
    expect(h.docker.runs).toEqual([]);
    expect(h.appEvents.ensured).toHaveLength(1);
    await h.service.refreshEventRoles();
    expect(h.appEvents.ensured).toHaveLength(2);
    expect(h.appEvents.ensured[1]).toEqual({ packageId: '@coopenomics/chatcoop', topics: ['core'] });
  });

  it('happy: снятие приложения стирает роль и останавливает её повторную выдачу', async () => {
    const h = buildHarness(true, false, true);
    await h.service.install(input);
    await h.service.uninstall('@coopenomics/chatcoop');
    expect(h.appEvents.revoked).toEqual(['@coopenomics/chatcoop']);
    await h.service.refreshEventRoles();
    expect(h.appEvents.ensured).toHaveLength(1);
  });
});

// «Выключить» на странице приложения (487-42, слово владельца 01.12.2026):
// контейнер останавливается сразу, даже при действующей подписке; «Включить»
// запускает его снова. Данные и база приложения не трогаются.
describe('InstallOrchestratorService — выключение и включение', () => {
  const PKG = '@voskhod/greetings';
  const CONTAINER = 'ext-greetings';
  const build = () => {
    const docker = new FakeDockerRunner();
    const registry = new FakeRegistryService();
    const stopped = new FakeStoppedApps();
    const databases = new FakeAppDatabase();
    const service = new InstallOrchestratorService(
      docker,
      new FakeHealthProbe(),
      new FakeOciTokenClient(),
      registry as unknown as SubgraphRegistryService,
      undefined,
      databases,
      undefined,
      stopped,
    );
    return { service, docker, registry, stopped, databases };
  };

  it('happy: выключение — контейнер остановлен (не удалён), схема снята, отметка сохранена', async () => {
    const h = build();
    await h.service.stop(PKG);
    expect(h.docker.stoppedContainers).toEqual([CONTAINER]);
    expect(h.docker.removed).toEqual([]);
    expect(h.registry.deactivated).toEqual([PKG]);
    expect(await h.service.stoppedPackages()).toEqual([PKG]);
  });

  it('happy: включение — контейнер запущен, схема возвращена, отметка снята', async () => {
    const h = build();
    h.docker.states.set(CONTAINER, { running: false, imageRef: 'img' });
    await h.service.stop(PKG);
    expect(await h.service.start(PKG)).toBe(true);
    expect(h.docker.startedContainers).toEqual([CONTAINER]);
    expect(h.registry.activated).toEqual([PKG]);
    expect(await h.service.stoppedPackages()).toEqual([]);
  });

  it('side: контейнер сняли, пока приложение было выключено — включение отвечает false, установку ведёт наблюдатель', async () => {
    const h = build();
    await h.service.stop(PKG);
    expect(await h.service.start(PKG)).toBe(false);
    expect(h.docker.startedContainers).toEqual([]);
    expect(await h.service.stoppedPackages()).toEqual([]);
  });

  it('side: подписка истекла у выключенного приложения — снятие стирает отметку, новая подписка устанавливает включённым', async () => {
    const h = build();
    await h.service.stop(PKG);
    await h.service.uninstall(PKG);
    expect(await h.service.stoppedPackages()).toEqual([]);
  });

  it('side: двойное нажатие «Выключить» — отметка одна, повтор без ошибки', async () => {
    const h = build();
    await h.service.stop(PKG);
    await h.service.stop(PKG);
    expect(await h.service.stoppedPackages()).toEqual([PKG]);
    expect(h.docker.removed).toEqual([]);
  });
});

describe('InstallOrchestratorService — ход установки', () => {
  const input: InstallExtensionInput = {
    packageId: '@voskhod/marketplace',
    version: '0.2.11',
    url: 'http://ext-voskhod-marketplace:3015/v1/graphql',
    imageRef: 'catalog-dev.blago.coop/voskhod/marketplace:0.2.11',
    containerName: 'ext-voskhod-marketplace',
    cooperativeJwt: 'jwt',
    coopname: 'voskhod',
  };

  const build = (withGrants = false) => {
    const h = buildHarness(withGrants);
    const progress = new InstallProgressService();
    const phases: string[] = [];
    const step = progress.step.bind(progress);
    progress.step = (packageId, phase, version) => {
      phases.push(phase);
      step(packageId, phase, version);
    };
    const service = new InstallOrchestratorService(
      h.docker,
      h.health,
      h.oci,
      h.registry as unknown as SubgraphRegistryService,
      withGrants ? h.grants : undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      progress,
    );
    return { ...h, service, progress, phases };
  };

  it('happy: обновление проходит шаги загрузка → запуск → проверка, неудачи нет', async () => {
    const h = build();
    const result = await h.progress.track(input.packageId, input.version, () => h.service.install(input));
    expect(result.status).toBe('applied');
    expect(h.phases).toEqual(['pull', 'start', 'health']);
    expect(h.progress.snapshot()).toEqual({ installing: [], failures: [] });
  });

  it('break: новая версия не ответила на проверку — неудача с причиной healthcheck и номером версии', async () => {
    const h = build();
    h.health.outcome = { ok: false, reason: 'timeout' };
    await h.progress.track(input.packageId, input.version, () => h.service.install(input));
    expect(h.progress.snapshot().failures).toEqual([
      expect.objectContaining({ packageId: input.packageId, version: '0.2.11', reason: 'healthcheck' }),
    ]);
  });

  it('side: версия ждёт согласия председателя — неудачей не записана, стол показывает запрос прав', async () => {
    const h = build(true);
    h.grants.issueError = new AppConsentRequiredError(input.packageId);
    const result = await h.service.install(input);
    expect(result).toEqual(expect.objectContaining({ status: 'failed', reason: 'consent-required' }));
    expect(h.progress.snapshot().failures).toEqual([]);
  });

  it('[apps.dev-mode.orchestrator.side.03] исходники — ход версии dev с шагами запуск → проверка; бэкенд не ответил — неудача dev; выпуск во время разработки не устанавливается', async () => {
    const h = build();
    const dev: InstallExtensionInput = {
      ...input,
      version: 'dev',
      imageRef: undefined,
      dev: { sourceDir: '/home/admin/app-marketplace/backend', command: ['sh', '-c', 'npm run start:dev'], image: 'node:22-slim' },
    };
    expect((await h.service.install(dev)).status).toBe('applied');
    expect(h.phases).toEqual(['start', 'health']);
    expect(h.progress.snapshot()).toEqual({ installing: [], failures: [] });
    h.health.outcome = { ok: false, reason: 'timeout' };
    expect((await h.service.devReload(input.packageId)).status).toBe('failed');
    expect(h.progress.snapshot().failures).toEqual([expect.objectContaining({ packageId: input.packageId, version: 'dev', reason: 'healthcheck' })]);
    // Плановая сверка ведёт установку выпуска: исходники остаются, образ не загружается.
    const skipped = await h.progress.track(input.packageId, input.version, () => h.service.install(input));
    expect(skipped).toMatchObject({ status: 'applied', containerReplaced: false });
    expect(h.docker.pulls).toEqual([]);
    expect(h.docker.runs).toHaveLength(1);
  });

  it('side: снятие приложения стирает ход и неудачу', async () => {
    const h = build();
    h.progress.failed(input.packageId, '0.2.11', 'docker-pull');
    await h.service.uninstall(input.packageId);
    expect(h.progress.snapshot().failures).toEqual([]);
  });
});

describe('InstallOrchestratorService — режим разработки (app-kit dev)', () => {
  const PKG = '@voskhod/marketplace';
  // Имя по кооперативу узла из окружения: тест не зависит от COOPNAME машины.
  const CONTAINER = extensionContainerName(PKG);
  const FRONT = devFrontendContainerName(PKG);
  const devInput: InstallExtensionInput = {
    packageId: PKG,
    version: 'dev',
    url: `http://${CONTAINER}:3015/v1/graphql`,
    healthUrl: `http://${CONTAINER}:3015/_health`,
    containerName: CONTAINER,
    containerNetwork: 'mono-ai-5_apps',
    containerEnv: { SUBGRAPH_PORT: '3015', COOPNAME: 'voskhod', TIMEZONE: 'Europe/Moscow' },
    corePorts: { ports: ['document', 'events.chain'], chainActions: ['marketplace::acceptorder'], registries: { programs: [] } },
    database: true,
    healthcheckTimeoutMs: 240_000,
    dev: {
      sourceDir: '/home/admin/app-marketplace/backend',
      command: ['sh', '-c', 'npm run start:dev'],
      image: 'node:22-slim',
      user: '1000:1000',
    },
  };
  const released: InstallExtensionInput = {
    packageId: PKG,
    version: '0.2.11',
    url: `http://${CONTAINER}:3015/v1/graphql`,
    imageRef: 'catalog-dev.blago.coop/voskhod/marketplace:0.2.11',
    containerName: CONTAINER,
    cooperativeJwt: 'jwt',
    coopname: 'voskhod',
  };

  it('[apps.dev-mode.orchestrator.happy.01] контейнер из исходников — то же имя, сеть и окружение, исходники примонтированы, команда наблюдения', async () => {
    const h = buildHarness(true, true, true);
    const result = await h.service.install(devInput);
    expect(result).toMatchObject({ status: 'applied', containerReplaced: true });
    expect(h.oci.calls).toEqual([]);
    expect(h.docker.pulls).toEqual([]);
    const run = h.docker.runs[0];
    expect(run.name).toBe(CONTAINER);
    expect(run.network).toBe('mono-ai-5_apps');
    expect(run.imageRef).toBe('node:22-slim');
    expect(run.mounts).toEqual([{ source: '/home/admin/app-marketplace/backend', target: '/home/admin/app-marketplace/backend' }]);
    expect(run.command).toEqual(['sh', '-c', 'npm run start:dev']);
    expect(run.user).toBe('1000:1000');
    expect(run.workdir).toBe('/home/admin/app-marketplace/backend');
    expect(run.labels?.['coop.extension.package']).toBe(PKG);
    // Окружение выпуска: подграф, кооператив, база, токен ядра, шина.
    expect(run.env).toMatchObject({ SUBGRAPH_PORT: '3015', COOPNAME: 'voskhod', CORE_PORTS_TOKEN: 'apt_token_1', EVENTS_TOPICS: 'chain' });
    expect(run.env?.DATABASE_URL).toContain('postgres://');
    // Права — из манифеста исходников.
    expect(h.grants.issued[0]).toMatchObject({ packageId: PKG, version: 'dev', ports: ['document', 'events.chain'] });
    expect(h.registry.upserts).toEqual([{ packageId: PKG, version: 'dev', url: devInput.url }]);
    expect(h.service.isDevSession(PKG)).toBe(true);
  });

  it('[apps.dev-mode.orchestrator.side.01] опрос каталога во время разработки — выпуск не замещает исходники', async () => {
    const h = buildHarness(true, true, true);
    await h.service.install(devInput);
    const runsBefore = h.docker.runs.length;
    const result = await h.service.install(released);
    expect(result).toMatchObject({ status: 'applied', containerReplaced: false });
    expect(h.docker.runs.length).toBe(runsBefore);
    expect(h.docker.pulls).toEqual([]);
    expect(h.grants.issued.length).toBe(1);
  });

  it('[apps.dev-mode.orchestrator.side.02] бэкенд из исходников не ответил — контейнер не снят, повтор подключения после правки', async () => {
    const h = buildHarness(true, true, true);
    h.health.outcome = { ok: false, reason: 'timeout' };
    const result = await h.service.install(devInput);
    expect(result).toMatchObject({ status: 'failed', reason: 'healthcheck' });
    expect(h.docker.removed).toEqual([]);
    expect(h.registry.upserts).toEqual([]);
    h.health.outcome = { ok: true, elapsedMs: 50 };
    const again = await h.service.devReload(PKG);
    expect(again).toMatchObject({ status: 'applied', containerReplaced: true });
    expect(h.registry.upserts).toEqual([{ packageId: PKG, version: 'dev', url: devInput.url }]);
    // Повтор подключения контейнер не пересоздаёт и ключ не перевыпускает.
    expect(h.docker.runs.length).toBe(1);
    expect(h.grants.issued.length).toBe(1);
  });

  it('[apps.dev-mode.orchestrator.happy.02] выключение режима — контейнер и заявка сняты, следующая установка выпуска идёт обычным путём', async () => {
    const h = buildHarness(true, true, true);
    await h.service.install(devInput);
    expect(await h.service.devStop(PKG)).toBe(true);
    expect(h.docker.removed).toContain(CONTAINER);
    expect(h.grants.revoked).toEqual([PKG]);
    expect(h.registry.deactivated).toEqual([PKG]);
    expect(h.service.isDevSession(PKG)).toBe(false);
    const result = await h.service.install(released);
    expect(result.status).toBe('applied');
    expect(h.docker.pulls.length).toBe(1);
    const last = h.docker.runs[h.docker.runs.length - 1];
    expect(last.imageRef).toBe(released.imageRef);
    expect(last.mounts).toBeUndefined();
    expect(last.command).toBeUndefined();
  });

  it('[apps.dev-mode.orchestrator.break.01] выключение и повтор подключения без режима — ничего не снимается', async () => {
    const h = buildHarness(true);
    expect(await h.service.devStop(PKG)).toBe(false);
    expect(h.docker.removed).toEqual([]);
    expect(h.grants.revoked).toEqual([]);
    expect(await h.service.devReload(PKG)).toMatchObject({ status: 'failed' });
    expect(h.registry.upserts).toEqual([]);
  });

  it('[apps.dev-mode.orchestrator.happy.03] фронт из исходников — dev-сервер Vite в сети приложений, без метки пакета; выключение снимает его', async () => {
    const h = buildHarness(true);
    await h.service.startDevFrontend(PKG, {
      sourceDir: '/home/admin/app-marketplace/frontend',
      image: 'node:22-slim',
      user: '1000:1000',
      base: '/backend/v1/apps-frontend/voskhod/marketplace/dev/',
    });
    const run = h.docker.runs[0];
    expect(run.name).toBe(FRONT);
    expect(run.mounts).toEqual([{ source: '/home/admin/app-marketplace/frontend', target: '/home/admin/app-marketplace/frontend' }]);
    expect(run.workdir).toBe('/home/admin/app-marketplace/frontend');
    expect(run.command).toEqual(expect.arrayContaining(['--base', '/backend/v1/apps-frontend/voskhod/marketplace/dev/', '--strictPort']));
    // Опрос каталога не считает dev-сервер установленным приложением.
    expect(run.labels?.['coop.extension.package']).toBeUndefined();
    expect(h.service.devFrontend(PKG)).toEqual({
      origin: `http://${FRONT}:5173`,
      base: '/backend/v1/apps-frontend/voskhod/marketplace/dev/',
    });
    expect(await h.service.devStop(PKG)).toBe(true);
    expect(h.docker.removed).toEqual([FRONT]);
    // Бэкенд из исходников не запускался — заявка ядра не трогается.
    expect(h.grants.revoked).toEqual([]);
    expect(h.service.devFrontend(PKG)).toBeNull();
  });

  it('[apps.dev-mode.orchestrator.break.02] ядро отказало в ключе — контейнер из исходников не запущен', async () => {
    const h = buildHarness(true, true, true);
    h.grants.issueError = new AppConsentRequiredError(PKG);
    const result = await h.service.install(devInput);
    expect(result).toMatchObject({ status: 'failed', reason: 'consent-required' });
    expect(h.docker.runs).toEqual([]);
  });
});
