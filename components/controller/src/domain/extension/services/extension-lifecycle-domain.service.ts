// domain/appstore/appstore-lifecycle-domain.service.ts

import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import * as Sentry from '@sentry/nestjs';
import { Gauge, register as globalRegistry } from 'prom-client';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { ExtensionDomainService } from '~/domain/extension/services/extension-domain.service';
import { ExtensionSchemaMigrationService } from './extension-schema-migration.service';
import { AppRegistry } from '~/extensions/extensions.registry';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import {
  EXTENSION_APP_TERMINATE_EVENT,
  type ExtensionAppTerminatePayload,
} from '@coopenomics/extension-kit';
import {
  ONBOARDING_COMPLETED_EVENT,
  type OnboardingCompletedPayload,
} from '~/domain/onboarding/events/onboarding-completed.event';

/** Метрика незапущенных расширений (C28-103). */
export const EXTENSIONS_NOT_RUNNING_METRIC = 'coop_extensions_not_running';

@Injectable()
export class ExtensionLifecycleDomainService<TConfig = any> {
  private activeAppMap: { [key: string]: { appInstance: any } } = {};

  /**
   * Хвост очереди операций жизненного цикла по каждому расширению.
   *
   * Запуск расширения длится секунды (у Образования — запись условий всех
   * групп в цепь), а `updateExtension` не ждёт его конца. Без очереди
   * выключение, пришедшее во время запуска, не находило расширение среди
   * работающих и ничего не останавливало; запуск затем завершался, и
   * выключенное приложение работало с объявленными шаблонами и программами
   * (blackbox 31.10.2026, «шаблоны выключенного Образования сняты с реестра»).
   * Теперь запуск, остановка и перезапуск одного расширения идут строго по
   * очереди: остановка дождётся запуска и снимет его. Разные расширения друг
   * друга не ждут.
   */
  private readonly lifecycleQueue = new Map<string, Promise<unknown>>();

  private serialize<T>(appName: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.lifecycleQueue.get(appName) ?? Promise.resolve();
    // Отказ прежней операции следующую не отменяет: её исход видит свой вызывающий.
    const current = previous.catch(() => undefined).then(operation);
    this.lifecycleQueue.set(appName, current);
    void current
      .catch(() => undefined)
      .finally(() => {
        if (this.lifecycleQueue.get(appName) === current) this.lifecycleQueue.delete(appName);
      });
    return current;
  }

  constructor(
    private readonly extensionDomainService: ExtensionDomainService<TConfig>,
    private readonly migrationService: ExtensionSchemaMigrationService,
    private readonly logger: WinstonLoggerService,
    private readonly eventEmitter: EventEmitter2,
    // Провайдеры расширений резолвятся через ModuleRef, а не через ссылку на
    // само приложение из `~/index`: та ссылка делала домен зависимым от точки
    // входа — модуль ядра импортировал файл, который его же и запускает.
    private readonly moduleRef: ModuleRef
  ) {
    this.logger.setContext(ExtensionLifecycleDomainService.name);
    this.registerNotRunningMetric();
  }

  /**
   * Сколько включённых расширений ядра не работает в этом процессе.
   *
   * Реестр расширений читается при запуске, и отсутствие расширения в списке
   * запущенных раньше не было видно нигде. 03.12.2026 на «Горожанах» процесс
   * ядра поднялся раньше, чем миграция добавила «Стол заказов» в реестр, и
   * полтора часа отвечал пайщикам без него: председатель трижды не смог
   * утвердить Положение (C28-103). Метрика считается при каждом опросе
   * Prometheus по живому реестру — значит, видит и строку, добавленную после
   * запуска процесса. Расширение, которое прямо сейчас запускается, не
   * считается. Тревога — CoopExtensionsNotRunning (playbooks).
   */
  private registerNotRunningMetric(): void {
    if (globalRegistry.getSingleMetric(EXTENSIONS_NOT_RUNNING_METRIC)) return;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const service = this;
    new Gauge({
      name: EXTENSIONS_NOT_RUNNING_METRIC,
      // i18n-ignore: описание метрики Prometheus для мониторинга узла, пайщику не показывается
      help: 'Включённые расширения ядра, которые не запущены в этом процессе',
      registers: [globalRegistry],
      async collect() {
        try {
          this.set((await service.notRunningApps()).length);
        } catch {
          // Реестр не прочитан — метрика не публикуется, а не врёт нулём.
          this.reset();
        }
      },
    });
  }

  /** Включённые расширения ядра (с классом в AppRegistry), не запущенные сейчас. */
  async notRunningApps(): Promise<string[]> {
    const apps = await this.extensionDomainService.getAppList({ enabled: true });
    return apps
      .map((app) => app.name as string)
      .filter((name) => AppRegistry[name] && !this.activeAppMap[name] && !this.lifecycleQueue.has(name));
  }

  /** Резолвер провайдеров для миграций расширения: тот же DI, вид попроще. */
  private get dependencyResolver() {
    return {
      get: <T,>(token: string | symbol | (new (...args: any[]) => any)): T =>
        this.moduleRef.get(token as never, { strict: false }),
    };
  }

  /**
   * Сверить capability-заявку расширения с тем, что контур действительно даёт.
   *
   * Заявка отвечает на вопрос «что этому расширению позволено просить», а не
   * «что позволено пайщику» — права пайщика проверяет само расширение на
   * границе своего API. Проверка делается один раз, при запуске: без
   * обязательного порта расширение всё равно упадёт, но упадёт позже, в
   * середине пользовательского сценария и с невнятной ошибкой DI.
   */
  private async assertRequestedPortsAvailable(
    appName: string,
    ports?: { required: ReadonlyArray<symbol>; optional: ReadonlyArray<symbol> }
  ): Promise<void> {
    if (!ports) return;

    const missing: string[] = [];
    for (const token of ports.required) {
      if (!(await this.isPortProvided(token))) {
        missing.push(token.description ?? String(token));
      }
    }

    if (missing.length > 0) {
      throw new Error(
        // i18n-ignore: ошибка конфигурации расширения при запуске контура (не заявлены порты) — разработческая, до пайщика не доходит
        `Расширение ${appName} не запускается: контур не предоставляет заявленные порты — ${missing.join(', ')}. ` +
          // i18n-ignore: продолжение технического сообщения о конфигурации портов расширения, до пайщика не доходит
          'Либо порт не привязан в InnercoopBridgeModule, либо расширение просит то, чего в этом кооперативе нет.'
      );
    }

    for (const token of ports.optional) {
      if (!(await this.isPortProvided(token))) {
        this.logger.warn(
          `[RUN_APP] Расширение ${appName}: необязательный порт ${token.description ?? String(token)} ` +
            'не предоставлен — связанные с ним возможности выключены'
        );
      }
    }
  }

  /**
   * Есть ли у порта реализация в этом контуре.
   *
   * Двумя способами намеренно: `get` не умеет провайдеров с областью видимости
   * (логгер объявлен транзиентным, потому что `setContext` мутирует инстанс),
   * а `resolve` создаёт экземпляр и потому дороже. Порт, доступный любым из
   * двух, — предоставлен.
   */
  private async isPortProvided(token: symbol): Promise<boolean> {
    try {
      this.moduleRef.get(token as never, { strict: false });
      return true;
    } catch {
      try {
        await this.moduleRef.resolve(token as never, undefined, { strict: false });
        return true;
      } catch {
        return false;
      }
    }
  }

  async runApps() {
    const apps = await this.extensionDomainService.getAppList({ enabled: true });
    for (const appData of apps) {
      if (!AppRegistry[appData.name]) continue;

      // Одно расширение не должно лишать кооператив остальных и самого узла.
      // Раньше запуск шёл одной цепочкой: чат не вошёл в Matrix — исключение
      // прерывало цикл, расширения после него оставались без инициализации
      // (карта кооператора падала на чтении конфига), а отказ onModuleInit мог
      // не дать контроллеру открыть порт вовсе. Упавшее расширение остаётся
      // незапущенным и видно в журнале ошибок; поднимается оно штатно —
      // перезапуском расширения или узла.
      try {
        await this.runApp(appData.name);
      } catch (error) {
        this.logger.error(`[RUN_APP] Расширение ${appData.name} не запустилось`, error as Error);
        Sentry.captureException(error, { tags: { extension: appData.name } });
      }
    }

    // Итог прохода: «запущено N из M» и кого нет — одной строкой журнала.
    const expected = apps.filter((app) => AppRegistry[app.name]).map((app) => app.name as string);
    const missing = expected.filter((name) => !this.activeAppMap[name]);
    // i18n-ignore: итог запуска пишется в журнал узла, пайщику не показывается
    const summary = `[RUN_APP] Запущено расширений: ${expected.length - missing.length} из ${expected.length}`;
    if (missing.length) this.logger.error(`${summary}; не запущены: ${missing.join(', ')}`);
    else this.logger.info(summary);
  }

  async runApp(appName: string) {
    return this.serialize(appName, () => this.runAppNow(appName));
  }

  async terminateApp(appName: string) {
    return this.serialize(appName, () => this.terminateAppNow(appName));
  }

  /** Остановка и запуск одной операцией: между ними не встанет чужая. */
  async restartApp(appName: string) {
    return this.serialize(appName, async () => {
      await this.terminateAppNow(appName);
      await this.runAppNow(appName);
      this.logger.info(`Расширение ${appName} перезапущено.`);
    });
  }

  private async runAppNow(appName: string) {
    this.logger.info(`[RUN_APP] Начало запуска расширения ${appName}`);

    if (this.activeAppMap[appName]) {
      this.logger.debug(`[RUN_APP] Расширение ${appName} уже запущено, пропускаем`);
      return;
    }

    let appData = await this.extensionDomainService.getAppByName(appName);
    if (!appData) {
      this.logger.warn(`[RUN_APP] Расширение ${appName} не найдено в базе данных`);
      return;
    }

    if (!appData.enabled) {
      this.logger.info(`[RUN_APP] Расширение ${appName} отключено, пропускаем`);
      return;
    }

    this.logger.debug(
      `[RUN_APP] Расширение ${appName} найдено и включено. Текущая версия: ${(appData as any).schema_version || 1}`
    );
    // Применяем миграции схемы перед инициализацией
    const AppClass = AppRegistry[appName];
    if (AppClass) {
      await this.assertRequestedPortsAvailable(appName, AppClass.ports);

      this.logger.debug(`[RUN_APP] Запуск миграции схемы для расширения ${appName}`);

      if (AppClass.extensionClass) {
        const extensionInstance = this.moduleRef.get(AppClass.extensionClass, { strict: false });
        if (extensionInstance?.defaultConfig) {
          const migratedExtension = await this.migrationService.migrateAndUpdateExtension(
            appName,
            extensionInstance.defaultConfig,
            this.dependencyResolver
          );
          if (migratedExtension) {
            appData = migratedExtension;
          }
        }
      }

      const moduleInstance = this.moduleRef.get(AppClass.class, { strict: false }); // Получаем инстанс модуля для инициализации

      await moduleInstance.initialize(appData.config); // Вызываем инициализацию модуля
      this.activeAppMap[appName] = { appInstance: moduleInstance }; // Сохраняем модуль как appInstance

      this.logger.info(`[RUN_APP] Расширение ${appName} успешно запущено`);
    } else {
      this.logger.warn(`[RUN_APP] Класс для расширения ${appName} не найден в AppRegistry`);
    }
  }

  private async terminateAppNow(appName: string) {
    const appData = this.activeAppMap[appName];
    if (appData) {
      this.eventEmitter.emit(EXTENSION_APP_TERMINATE_EVENT, { appName } satisfies ExtensionAppTerminatePayload);
      delete this.activeAppMap[appName];
      this.logger.info(`Расширение ${appName} остановлено.`);
    } else {
      this.logger.info(`Расширение ${appName} не найдено.`);
    }
  }

  /**
   * Авто-перезапуск расширения после завершения его L1-онбординга.
   *
   * Логика — раздел 7.1 плана C28-10 (вариант (в) auto-restart): сервис
   * онбординга расширения эмиттит ONBOARDING_COMPLETED_EVENT, когда все
   * _done флаги в extension.config встали; lifecycle ловит и перезапускает
   * расширение, чтобы initialize(config) увидел актуальный config и
   * перерегистрировал оферты/программы в AgreementRegistryService.
   *
   * Совет ничего не нажимает.
   */
  @OnEvent(ONBOARDING_COMPLETED_EVENT)
  async onOnboardingCompleted(payload: OnboardingCompletedPayload) {
    const { extension_name } = payload;
    this.logger.info(
      `[ONBOARDING_COMPLETED] получено событие для ${extension_name}, инициирую restartApp`
    );
    try {
      await this.restartApp(extension_name);
    } catch (error) {
      this.logger.error(
        `[ONBOARDING_COMPLETED] restartApp(${extension_name}) упал: ${(error as Error).message}`,
        (error as Error).stack
      );
    }
  }
}
