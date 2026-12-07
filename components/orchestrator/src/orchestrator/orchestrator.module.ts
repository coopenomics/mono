/**
 * @fileoverview Nest-модуль orchestrator'а: REST-эндпоинты, install-pipeline,
 * shell-out импленты Docker/Health/OCI портов.
 *
 * Story 10.4: добавлены InstallOrchestratorService + порты + shell-out
 * импленты. catalog-delivery base URL берётся из ENV (CATALOG_DELIVERY_BASE_URL).
 */
import { Module } from '@nestjs/common';
import { GatewayModule } from '../gateway/gateway.module';
import { DatabaseModule } from '../database/database.module';
import { STOPPED_APPS, StoppedAppsStore } from './stopped-apps.store';
import { APP_PORTS_STORE, AppPortsStore } from '../app-ports/app-ports.store';
import { AppPortsBroker } from '../app-ports/app-ports.broker';
import { AppPortsController, AppPublicController } from '../app-ports/app-ports.controller';
import { AppPublicForwarder } from '../app-ports/app-public.forwarder';
import { CompositionController } from './composition.controller';
import { InstallController } from './install.controller';
import { InstallOrchestratorService } from './install-orchestrator.service';
import { INSTALL_PROGRESS_NOTIFIER, InstallProgressService } from './install-progress';
import { MetricsController } from './metrics.controller';
import { HttpInstallProgressNotifier } from './install-progress-notifier.impl';
import { APP_DATABASE, APP_EVENTS, APP_GRANTS, DOCKER_RUNNER, HEALTH_PROBE, OCI_TOKEN_CLIENT } from './ports';
import { RedisAppEvents } from './app-events.impl';
import { PostgresAppDatabase } from './app-database.impl';
import { HttpAppGrants } from './app-grants.impl';
import { loadAppConfig } from '../config/app-config';
import { ShellDockerRunner } from './docker-runner.impl';
import { HttpHealthProbe } from './health-probe.impl';
import { CatalogDeliveryOciTokenClient } from './oci-token-client.impl';

@Module({
  imports: [GatewayModule, DatabaseModule],
  controllers: [CompositionController, InstallController, AppPortsController, AppPublicController, MetricsController],
  providers: [
    InstallOrchestratorService,
    // Ход установки и обновления (04.12.2026): стол показывает шаги, ядро
    // получает сигнал на каждую перемену. Без SERVER_SECRET сигнала нет —
    // стол перечитает витрину по опросу установленных приложений ядром.
    InstallProgressService,
    {
      provide: INSTALL_PROGRESS_NOTIFIER,
      useFactory: () => {
        const secret = process.env.SERVER_SECRET;
        if (!secret) return undefined;
        return new HttpInstallProgressNotifier(new URL(loadAppConfig().coreSubgraphUrl).origin, secret);
      },
    },
    { provide: STOPPED_APPS, useClass: StoppedAppsStore },
    // Порты приложений (01.12.2026): учёт поставщиков и посредник вызовов.
    { provide: APP_PORTS_STORE, useClass: AppPortsStore },
    AppPortsBroker,
    AppPublicForwarder,
    { provide: DOCKER_RUNNER, useClass: ShellDockerRunner },
    { provide: HEALTH_PROBE, useClass: HttpHealthProbe },
    {
      provide: OCI_TOKEN_CLIENT,
      useFactory: () => new CatalogDeliveryOciTokenClient(process.env.CATALOG_DELIVERY_BASE_URL ?? 'http://catalog-delivery:3000'),
    },
    {
      // Заявки приложений на порты ядра. Без SERVER_SECRET узла заявку
      // завести нечем — приложение ставится без доступа к портам ядра.
      provide: APP_GRANTS,
      useFactory: () => {
        const secret = process.env.SERVER_SECRET;
        if (!secret) return undefined;
        // APPS_CORE_PORTS_URL — вход портов ядра в закрытой сети приложений (шлюз портов узла).
        return new HttpAppGrants(new URL(loadAppConfig().coreSubgraphUrl).origin, secret, fetch, process.env.APPS_CORE_PORTS_URL);
      },
    },
    {
      // Собственные базы приложений (487-42). Пароли ролей выводятся из
      // SERVER_SECRET: без него узел баз не выдаёт, и приложение с базой не
      // устанавливается. APPS_DB_ADMIN_URL — PostgreSQL, где живут базы
      // приложений (по умолчанию база оркестратора), APPS_DB_HOST — его адрес
      // из сети приложений.
      provide: APP_DATABASE,
      useFactory: () => {
        const secret = process.env.SERVER_SECRET;
        if (!secret) return undefined;
        const cfg = loadAppConfig();
        return new PostgresAppDatabase({
          adminUrl: process.env.APPS_DB_ADMIN_URL || cfg.postgresUrl,
          appHost: process.env.APPS_DB_HOST || undefined,
          secret,
          coopname: cfg.coopname,
        });
      },
    },
    {
      // Шина событий узла (487-42): роли Redis приложений. Пароли ролей
      // выводятся из SERVER_SECRET. APPS_REDIS_ADMIN_URL — Redis узла с правом
      // вести роли, APPS_REDIS_HOST — его адрес из сети приложений. Без них
      // приложение с темами шины в манифесте не устанавливается.
      provide: APP_EVENTS,
      useFactory: () => {
        const secret = process.env.SERVER_SECRET;
        const adminUrl = process.env.APPS_REDIS_ADMIN_URL;
        if (!secret || !adminUrl) return undefined;
        return new RedisAppEvents({
          adminUrl,
          appHost: process.env.APPS_REDIS_HOST || undefined,
          secret,
          coopname: loadAppConfig().coopname,
        });
      },
    },
  ],
  // WatcherModule инжектит install-pipeline в on-chain watcher.
  exports: [InstallOrchestratorService, InstallProgressService],
})
export class OrchestratorModule {}
