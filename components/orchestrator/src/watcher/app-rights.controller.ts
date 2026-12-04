/**
 * @fileoverview Права ядра приложения и сигнал повторной установки — для ядра узла (487-37).
 *
 * Ядро показывает председателю, какие права просит действующая версия
 * приложения, и после согласия просит повторить установку. Права читаются из
 * манифеста версии тем же путём, каким их возьмёт установка: председатель
 * соглашается ровно с тем, что оркестратор заявит ядру.
 */
import { Controller, Get, HttpCode, Inject, Optional, Param, Post } from '@nestjs/common';
import { InstallOrchestratorService } from '../orchestrator/install-orchestrator.service';
import { InstallProgressService } from '../orchestrator/install-progress';
import { CatalogDeliveryHttpError } from './catalog-delivery-release-metadata.impl';
import {
  APPS_CONTRACT_EVENT_STREAM,
  RELEASE_METADATA_PORT,
  type AppsContractEventStreamPort,
  type ReleaseMetadataPort,
} from './ports';

interface AppRightsResponse {
  /** Действующая версия пакета; `null` — выпуска нет либо версия неизвестна. */
  version: string | null;
  ports: string[];
  chain_actions: string[];
}

@Controller('v1/internal/extensions')
export class AppRightsController {
  constructor(
    @Inject(RELEASE_METADATA_PORT) private readonly metadata: ReleaseMetadataPort,
    @Inject(APPS_CONTRACT_EVENT_STREAM) private readonly stream: AppsContractEventStreamPort,
    @Optional() @Inject(InstallProgressService) private readonly progress?: InstallProgressService,
  ) {}

  /** Права ядра, которые просит действующая версия пакета. Пакет без бэкенда прав не просит. */
  @Get('rights/:scope/:name')
  async rights(@Param('scope') scope: string, @Param('name') name: string): Promise<AppRightsResponse> {
    const packageId = packageIdOf(scope, name);
    let spec: Awaited<ReturnType<ReleaseMetadataPort['fetchInstallSpec']>>;
    let version: string | null;
    try {
      [spec, version] = await Promise.all([
        this.metadata.fetchInstallSpec({ packageId, version: '' }),
        this.metadata.latestVersion?.(packageId) ?? Promise.resolve(null),
      ]);
    } catch (err) {
      // Каталог не дал доступа к пакету (подписка отменена или не оформлена) —
      // это не сбой: версии для узла нет, права ядро берёт из каталога сам
      // (01.12.2026: каждый запрос стола после отписки печатал 500 со стеком).
      if (err instanceof CatalogDeliveryHttpError && err.noAccess) return { version: null, ports: [], chain_actions: [] };
      throw err;
    }
    return {
      version,
      ports: spec?.corePorts?.ports ?? [],
      chain_actions: spec?.corePorts?.chainActions ?? [],
    };
  }

  /**
   * Сверить версию пакета с каталогом сейчас и установить новую: председатель
   * дал согласие на права либо нажал «Обновить». Стол видит отметку «узел
   * сверяет версию», пока опрос не начал установку либо не нашёл, что устанавливать нечего.
   */
  @Post('recheck/:scope/:name')
  @HttpCode(200)
  recheck(@Param('scope') scope: string, @Param('name') name: string): { ok: true } {
    const packageId = packageIdOf(scope, name);
    if (this.stream.recheck !== undefined) this.progress?.queue(packageId);
    this.stream.recheck?.(packageId);
    return { ok: true };
  }
}

/**
 * Выключить и включить приложение (487-42, слово владельца 01.12.2026) — на
 * том же контроллере, что и повторная установка: оба действия меняют то, что
 * опрос каталога делает с пакетом.
 */
@Controller('v1/internal/extensions')
export class AppRunStateController {
  constructor(
    @Inject(APPS_CONTRACT_EVENT_STREAM) private readonly stream: AppsContractEventStreamPort,
    private readonly orchestrator: InstallOrchestratorService,
  ) {}

  /** Остановить контейнер сразу: подписка идёт, данные остаются. */
  @Post('stop/:scope/:name')
  @HttpCode(200)
  async stop(@Param('scope') scope: string, @Param('name') name: string): Promise<{ ok: true; running: false }> {
    await this.orchestrator.stop(packageIdOf(scope, name));
    return { ok: true, running: false };
  }

  /**
   * Запустить контейнер снова. Контейнера нет — опрос установит приложение
   * заново; в обоих случаях опрос сразу сверяет версию: выпуск, вышедший за
   * время выключения, устанавливается.
   */
  @Post('start/:scope/:name')
  @HttpCode(200)
  async start(@Param('scope') scope: string, @Param('name') name: string): Promise<{ ok: true; running: boolean }> {
    const packageId = packageIdOf(scope, name);
    const running = await this.orchestrator.start(packageId);
    if (running) this.stream.recheck?.(packageId);
    else this.stream.forget?.(packageId);
    return { ok: true, running };
  }
}

/** `voskhod` + `exampleapp` → `@voskhod/exampleapp`. */
function packageIdOf(scope: string, name: string): string {
  return `${scope.startsWith('@') ? scope : `@${scope}`}/${name}`;
}
