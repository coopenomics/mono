/**
 * @fileoverview REST API установки/снятия subgraph-расширений.
 *
 * Story 10.4: тонкая обёртка над {@link InstallOrchestratorService}.
 * Реальный pipeline (OCI pull → compose up → healthcheck → registry)
 * живёт в сервисе. Сюда приходят запросы из mono controller'а
 * (mutation approvePackage → orchestrator REST install) и из E2E.
 *
 * `install` возвращает discriminated outcome (`applied | failed`);
 * клиент должен switch'ить на `status` поле.
 */
import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import {
  InstallOrchestratorService,
  InstallExtensionInput,
  InstallOutcome,
} from './install-orchestrator.service';
import { SupergraphRefreshService } from '../gateway/supergraph-refresh.service';
import { SubgraphRegistryService } from '../gateway/subgraph-registry.service';
import { InstallProgressService, type InstallFailureItem, type InstallProgressItem } from './install-progress';

interface UninstallResult {
  ok: boolean;
  deactivated: string;
}

@Controller('v1/internal/extensions')
export class InstallController {
  constructor(
    private readonly orchestrator: InstallOrchestratorService,
    private readonly refresh: SupergraphRefreshService,
    private readonly registry: SubgraphRegistryService,
    private readonly progress: InstallProgressService,
  ) {}

  /**
   * Ход установки (04.12.2026): какие версии узел устанавливает сейчас и на каком
   * шаге, чем кончилась последняя неудачная попытка. Стол показывает это на
   * странице приложения вместо «Доступна» без движения.
   */
  @Get('progress')
  installProgress(): { installing: InstallProgressItem[]; failures: InstallFailureItem[] } {
    return this.progress.snapshot();
  }

  /**
   * Установленные приложения с бэкендом: ядро считает по ним «установлено» у
   * приложений без стола (487-48). `schemaExcluded` — причина, по которой
   * шлюз не подключил приложение к схеме (03.12.2026): стол показывает её на
   * странице приложения вместо общей ошибки запроса.
   */
  @Get('installed')
  async installed(): Promise<{
    items: Array<{ packageId: string; version: string; active: boolean; schemaExcluded?: string }>;
  }> {
    const excluded = this.refresh.excludedReasons();
    const items = await this.registry.listInstalled();
    return {
      items: items.map((i) => {
        const reason = excluded.get(i.packageId);
        return reason ? { ...i, schemaExcluded: reason } : i;
      }),
    };
  }

  @Post('install')
  async install(@Body() input: InstallExtensionInput): Promise<InstallOutcome> {
    const outcome = await this.progress.track(input.packageId, input.version, () => this.orchestrator.install(input));
    // Схема пересобирается сразу, а не на следующем опросе реестра: стол
    // перечитывает расширения после ответа установки.
    if (outcome.status === 'applied') await this.refresh.trigger(outcome.containerReplaced === true);
    return outcome;
  }

  @Delete('uninstall/:packageId')
  async uninstall(@Param('packageId') packageId: string): Promise<UninstallResult> {
    await this.orchestrator.uninstall(packageId);
    await this.refresh.trigger();
    return { ok: true, deactivated: packageId };
  }
}
