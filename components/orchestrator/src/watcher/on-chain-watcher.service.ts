/**
 * @fileoverview On-chain watcher (Story 10.5). Слушает события
 * apps-contract в Коопеномиксе и автоматически синхронизирует
 * состояние установленных расширений с тем, что в блокчейне.
 *
 * Source-of-truth — chain. Если на orchestrator-ноде установлено
 * что-то, чего нет в chain'е (или есть, но release отозван), оно
 * uninstall'ится. Если в chain'е появилось новое — install'ится.
 *
 * Логика:
 *  - `release-published`: проверить, виден ли релиз нашему кооперативу
 *    через scope (all / subnets / cooperatives) и есть ли у нас
 *    активная подписка → install pipeline.
 *  - `subscription-activated`: дотянуть active-релиз из apps-catalog'а
 *    → install pipeline.
 *  - `release-withdrawn`: если этот пакет был активен — uninstall.
 *  - `subscription-expired`: uninstall расширения.
 *
 * Все три сценария проходят через {@link InstallOrchestratorService}
 * → одно место решения «как ставить»; watcher только триггерит.
 *
 * Идемпотентность: install pipeline сам upsert'ит registry — повторный
 * вызов с тем же `(packageId, version)` no-op. Uninstall переводит
 * запись в active=false; повторный uninstall тоже no-op.
 */
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import {
  APPS_CONTRACT_EVENT_STREAM,
  AppsContractEvent,
  AppsContractEventStreamPort,
  RELEASE_METADATA_PORT,
  ReleaseInstallSpec,
  ReleaseMetadataPort,
} from './ports';
import { InstallOrchestratorService } from '../orchestrator/install-orchestrator.service';
import { AppConsentRequiredError } from '../orchestrator/ports';
import { SubgraphRegistryService } from '../gateway/subgraph-registry.service';
import { SupergraphRefreshService } from '../gateway/supergraph-refresh.service';
import { FrontendCacheService } from '../frontend-cache/frontend-cache.service';
import { InstallProgressService } from '../orchestrator/install-progress';

export interface OnChainWatcherConfig {
  /** Имя нашего кооператива — нужно для фильтрации scope=cooperatives. */
  coopname: string;
  /**
   * Фолбэк-JWT для docker pull, если metadata-порт не вернул
   * per-package JWT (`spec.pullJwt`) — например, при статической
   * конфигурации без signed-request ключа.
   */
  cooperativeJwt?: string;
  /** Docker-сеть, в которую подключаются контейнеры расширений. */
  extensionsNetwork?: string;
}

@Injectable()
export class OnChainWatcherService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OnChainWatcherService.name);
  private subscription?: { unsubscribe(): void };

  constructor(
    @Inject(APPS_CONTRACT_EVENT_STREAM) private readonly stream: AppsContractEventStreamPort,
    @Inject(RELEASE_METADATA_PORT) private readonly metadata: ReleaseMetadataPort,
    @Inject('ON_CHAIN_WATCHER_CONFIG') private readonly cfg: OnChainWatcherConfig,
    private readonly orchestrator: InstallOrchestratorService,
    private readonly registry: SubgraphRegistryService,
    private readonly frontendCache: FrontendCacheService,
    @Optional() private readonly refresh?: SupergraphRefreshService,
    @Optional() @Inject(InstallProgressService) private readonly progress?: InstallProgressService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.subscription = await this.stream.subscribe((e) => this.handle(e));
    this.logger.log(`on-chain watcher started (coopname=${this.cfg.coopname})`);
  }

  onApplicationShutdown(): void {
    this.subscription?.unsubscribe();
  }

  /**
   * @internal exposed для юнит-тестов — гонять без bootstrap'а Nest'а.
   */
  async handle(e: AppsContractEvent): Promise<void> {
    switch (e.kind) {
      case 'release-published':
        return this.handleReleasePublished(e);
      case 'subscription-activated':
        return this.handleSubscriptionActivated(e);
      case 'release-withdrawn':
        return this.handleReleaseWithdrawn(e);
      case 'subscription-expired':
        return this.handleSubscriptionExpired(e);
    }
  }

  private async handleReleasePublished(
    e: Extract<AppsContractEvent, { kind: 'release-published' }>,
  ): Promise<void> {
    if (!this.isReleaseVisibleToCoop(e)) {
      this.logger.debug(
        `release-published ${e.packageId}@${e.version} вне scope нашего coopname=${this.cfg.coopname} → ignore`,
      );
      return;
    }
    const spec = await this.metadata.fetchInstallSpec({
      packageId: e.packageId,
      version: e.version,
    });
    if (spec === null) {
      // У пакета только фронт-часть: ключа ядра у него нет, фронт обновляется сразу.
      await this.tracked(e.packageId, e.version, async () => {
        this.progress?.step(e.packageId, 'frontend');
        await this.syncCachedFrontend(e.packageId);
      });
      this.logger.warn(
        `release-published ${e.packageId}@${e.version}: metadata not found, install skipped`,
      );
      return;
    }
    await this.tracked(e.packageId, spec.version ?? e.version, async () => {
      // Бэкенд раньше фронта (487-37): версия, которая ждёт согласия председателя
      // на новые права, не устанавливается, и фронт новой версии к прежнему бэкенду не подключается.
      await this.callInstall(e.packageId, e.version, spec);
      // Бэкенд версии стоит — фронт этой версии грузится всегда, а не только
      // поверх кэша: первая загрузка фронта могла не удаться (каталог
      // недоступен, пакет без файлов сборки), и иначе новая версия фронт так и
      // не получила бы до перезапуска оркестратора (487-42, greetings 0.1.0).
      this.progress?.step(e.packageId, 'frontend');
      await this.loadFrontend(e.packageId);
    });
  }

  /**
   * Установка версии с ходом для стола: шаги отмечают установка и загрузка
   * фронта. Без учёта хода (тесты, узел без него) — установка как есть.
   */
  private tracked(packageId: string, version: string | null, work: () => Promise<void>): Promise<void> {
    return this.progress ? this.progress.track(packageId, version, work) : work();
  }

  /**
   * E12-2: обновить фронт-часть у уже установленных пакетов. Кэш как
   * маркер подписки: «не закэширован, но подписан» получает фронт на
   * subscription-activated первого снимка при следующем старте.
   */
  private async syncCachedFrontend(packageId: string): Promise<void> {
    if (await this.frontendCache.isCached(packageId)) {
      await this.loadFrontend(packageId);
    }
  }

  /**
   * Загрузить стол приложения. Источник недоступен либо сборка не прошла
   * сверку — исключение: поток событий повторяет событие тем же механизмом,
   * что и установку бэкенда (487-56, находка О6). До 05.12.2026 исход не
   * читался, и новый бэкенд работал со старым столом до следующего выпуска.
   * У выпуска нет стола (`evicted`) — не сбой: приложение работает без него.
   */
  private isDevActive(packageId: string): boolean {
    return Boolean(this.orchestrator.isDevSession?.(packageId) || this.orchestrator.devFrontend?.(packageId));
  }

  private async loadFrontend(packageId: string): Promise<void> {
    if (this.isDevActive(packageId)) {
      this.logger.log(`загрузка фронта ${packageId} отложена: приложение в режиме разработки`);
      return;
    }
    const outcome = await this.frontendCache.syncPackage(packageId);
    if (outcome?.status === 'skipped' || outcome?.status === 'rejected') {
      throw new Error(`стол приложения ${packageId} не загружен: ${outcome.reason}`);
    }
  }

  private async handleSubscriptionActivated(
    e: Extract<AppsContractEvent, { kind: 'subscription-activated' }>,
  ): Promise<void> {
    if (e.coopname !== this.cfg.coopname) return;
    // На subscription-activated нам не приходит конкретная версия —
    // нужно сходить в apps-catalog за active-релизом. fetchInstallSpec
    // с пустой version интерпретируется реальным impl'ом как «дай active».
    const spec = await this.metadata.fetchInstallSpec({
      packageId: e.packageId,
      version: '',
    });
    if (spec === null) {
      // Пакет только с фронт-частью спеки бэкенда не имеет: его установка —
      // кэш install.js выше. Пустая спека у пакета с бэкендом означает, что
      // активного выпуска в каталоге нет.
      if (!this.isDevActive(e.packageId)) {
        await this.frontendCache.syncPackage(e.packageId);
      }
      this.logger.log(
        `subscription-activated ${e.packageId}: спеки бэкенда нет — установлена только фронт-часть`,
      );
      return;
    }
    // Так как реальной версии в event'е нет, оставим version пустой —
    // реальный fetchInstallSpec impl должен резолвить и возвращать
    // активную версию через расширение spec'а. На текущем shape'е
    // используем packageId как метку записи — registry хранит
    // packageId как primary key, версия пишется отдельным полем.
    await this.tracked(e.packageId, spec.version ?? null, async () => {
      await this.callInstall(e.packageId, 'active', spec);
      // E12-2: фронт-часть кэшируется после бэкенда (487-37). Приложение, которое
      // ждёт согласия председателя на права ядра, стол не показывает: фронт без
      // бэкенда дал бы рабочий стол с отказами на каждый запрос.
      this.progress?.step(e.packageId, 'frontend');
      await this.loadFrontend(e.packageId);
    });
  }

  private async handleReleaseWithdrawn(
    e: Extract<AppsContractEvent, { kind: 'release-withdrawn' }>,
  ): Promise<void> {
    // Отзыв выпуска снимает приложение целиком, как конец подписки (решение
    // владельца 06.12.2026, находка О12): прежде снимались только схема и стол,
    // а контейнер, ключ ядра и порты оставались. Наблюдатель получает событие, когда у
    // пакета не осталось ни одного выпуска; отзыв одной версии при живой
    // прежней ведёт обновление на прежнюю. База приложения остаётся (О16).
    await this.orchestrator.uninstall(e.packageId);
    await this.frontendCache.evict(e.packageId);
    this.logger.log(`release-withdrawn ${e.packageId}@${e.version} → снято с узла`);
  }

  private async handleSubscriptionExpired(
    e: Extract<AppsContractEvent, { kind: 'subscription-expired' }>,
  ): Promise<void> {
    if (e.coopname !== this.cfg.coopname) return;
    // Запись реестра выключается, контейнер приложения снимается.
    await this.orchestrator.uninstall(e.packageId);
    // E12-2: подписка кончилась — фронт убирается из кэша, desktop
    // перестаёт получать install.js этого пакета.
    await this.frontendCache.evict(e.packageId);
    this.logger.log(`subscription-expired ${e.packageId} → deactivated`);
  }

  private isReleaseVisibleToCoop(
    e: Extract<AppsContractEvent, { kind: 'release-published' }>,
  ): boolean {
    switch (e.scopeType) {
      case 'all':
        return true;
      case 'cooperatives':
        return (e.scopeCoopnames ?? []).includes(this.cfg.coopname);
      case 'subnets':
        // Subnet-фильтрация требует знания нашего subnet_id — отдельный
        // конфиг; пока считаем что watcher на этой ноде subnet-aware
        // на уровне stream'а (он не должен присылать чужие subnets).
        return true;
      case 'empty':
        return false;
    }
  }

  private async callInstall(
    packageId: string,
    version: string,
    spec: ReleaseInstallSpec,
  ): Promise<void> {
    const result = await this.orchestrator.install({
      packageId,
      // Номер версии из метаданных: активация подписки передаёт `active`.
      version: spec.version ?? version,
      url: spec.url,
      imageRef: spec.imageRef,
      composeService: spec.composeService,
      composeFile: spec.composeFile,
      containerName: spec.containerName,
      containerNetwork: this.cfg.extensionsNetwork,
      containerEnv: spec.containerEnv,
      corePorts: spec.corePorts,
      database: spec.database,
      appPorts: spec.appPorts,
      healthUrl: spec.healthUrl,
      cooperativeJwt: spec.pullJwt ?? this.cfg.cooperativeJwt,
      coopname: this.cfg.coopname,
    });
    if (result.status === 'failed' && result.reason === 'consent-required') {
      // Не сбой: приложение ждёт согласия председателя. Исключение сообщает
      // потоку событий, что версия не установлена и установку следует повторить.
      throw new AppConsentRequiredError(packageId);
    }
    if (result.status === 'failed') {
      this.logger.error(
        `install via watcher failed: ${packageId}@${version} reason=${result.reason} ${result.error}`,
      );
      // О неудаче сообщаем исключением: поток событий по нему понимает, что
      // подписка не установлена, и повторяет установку позже. Без этого
      // сбой сети при первом docker pull оставлял приложение неустановленным
      // до перезапуска оркестратора (найдено 25.11.2026 на exampleapp).
      throw new Error(`установка ${packageId} не удалась (${result.reason}): ${result.error}`);
    }
    // Контейнер заменён — шлюз пересобирает схему сразу: у новой версии
    // приложения она другая, а отпечаток реестра (имя и адрес) прежний.
    if (result.containerReplaced === true) await this.refresh?.trigger(true);
  }
}
