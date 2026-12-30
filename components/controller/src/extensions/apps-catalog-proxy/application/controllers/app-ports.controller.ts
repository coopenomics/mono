import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Delete, Headers, HttpCode, HttpException, Param, Post, Put } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import { IntercoopError, parseFederationManifest } from '@coopenomics/intercoop';
import { AppPortGrantsService } from '../services/app-port-grants.service';
import { AppRightsConsentService } from '../services/app-rights-consent.service';
import { AppRegistriesService } from '../services/app-registries.service';
import { RemotePortsService } from '../services/remote-ports.service';
import { AppDevSessionService } from '../services/app-dev-session.service';
import { DeveloperLiveFeedService } from '../services/developer-live-feed.service';

/** Сравнение секретов за постоянное время: длина ответа не выдаёт совпавшую часть. */
export function sameSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Вход только для сервисов узла: межсервисный `server-secret`.
 *
 * @throws DomainError `APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY` — секрета нет или он не тот.
 */
function assertNodeService(config: ConfigService, secret: string | undefined): void {
  if (!sameSecret(secret, config.get<string>('SERVER_SECRET'))) {
    throw DomainError.unauthorized('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
  }
}

/**
 * Вход портов ядра для приложений каталога (487-17, ADR-18).
 *
 * `POST /v1/internal/ports/:port/:method` — тело `{ args: [...] }`, ответ
 * `{ result }`. Приложение в своём контейнере предъявляет токен приложения
 * (`Authorization: Bearer apt_…`), выданный при установке. Маршрут доступен из
 * docker-сети узла; наружу его не публикует ни nginx стенда, ни шлюз.
 */
@Controller('v1/internal/ports')
export class AppPortsController {
  constructor(
    private readonly grants: AppPortGrantsService,
    private readonly ports: RemotePortsService,
  ) {}

  /**
   * Вызвать метод порта от имени приложения.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID` — токена нет, он неизвестен или отозван.
   */
  @Post(':port/:method')
  @HttpCode(200)
  async call(
    @Headers('authorization') authorization: string | undefined,
    @Param('port') port: string,
    @Param('method') method: string,
    @Body() body: { args?: unknown[] } | undefined,
  ): Promise<{ result: unknown }> {
    const token = authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const grant = await this.grants.byToken(token);
    if (!grant) throw DomainError.unauthorized('APPS_CATALOG_PROXY_APP_PORT_TOKEN_INVALID');
    const args = Array.isArray(body?.args) ? body.args : [];
    let result: unknown;
    try {
      result = await this.ports.call(grant, platformSettings().coopname, port, method, args);
    } catch (err) {
      // Ошибки протокола федерации (`INTERCOOP_*`) несут собственный HTTP-статус
      // и тело `{ code, message, params?, retryable }` (ARCH §Formats).
      if (err instanceof IntercoopError) throw new HttpException(err.toPayload(), err.httpStatus);
      throw err;
    }
    // undefined в JSON пропадает вместе с ключом — клиенту отдаём явный null.
    return { result: result === undefined ? null : result };
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
}

function extractGrantRequest(body: { ports?: unknown; chain_actions?: unknown; version?: unknown; registries?: unknown; federation?: unknown } | undefined) {
  const rawRegistries = asRecord(body?.registries);
  const federation = parseFederationManifest(body?.federation ?? rawRegistries?.federation);
  const basePorts = stringList(body?.ports);
  return {
    declared: {
      ports: federation ? [...basePorts, ...federation.ports] : basePorts,
      chainActions: stringList(body?.chain_actions),
    },
    version: typeof body?.version === 'string' ? body.version : '',
    registriesPayload: federation ? { ...(rawRegistries ?? {}), federation } : body?.registries,
  };
}

/**
 * Заявки приложений: оркестратор узла заводит заявку при установке приложения
 * и стирает при снятии. Вход — межсервисный `server-secret`, как у остальных
 * обращений сервисов узла к ядру.
 */
@Controller('v1/internal/app-grants')
export class AppPortGrantsController {
  constructor(
    private readonly grants: AppPortGrantsService,
    private readonly consents: AppRightsConsentService,
    private readonly config: ConfigService,
    private readonly registries: AppRegistriesService,
    // Модульные тесты заявок собирают контроллер без режима разработки.
    private readonly devSessions?: AppDevSessionService,
  ) {}

  private assertService(secret: string | undefined): void {
    assertNodeService(this.config, secret);
  }

  /**
   * Завести или заменить заявку пакета. Ответ несёт токен приложения — его
   * оркестратор кладёт в окружение контейнера.
   *
   * Ключ выдаётся только в пределах согласия председателя. Версия, которая
   * просит больше, получает отказ 409: оркестратор оставляет работать прежнюю
   * версию с прежним ключом, запрос новых прав ждёт ответа председателя.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED` — версия просит права сверх согласия.
   */
  @Put(':scope/:name')
  async issue(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Body() body: { ports?: unknown; chain_actions?: unknown; version?: unknown; registries?: unknown; federation?: unknown } | undefined,
  ): Promise<{ token: string; ports: string[]; chain_actions: string[] }> {
    this.assertService(secret);
    const packageId = packageIdOf(scope, name);
    const { declared, version, registriesPayload } = extractGrantRequest(body);
    // Режим разработки (`app-kit dev`): права из исходников разработчика на
    // стенде разработки выдаются без согласия председателя — только пока
    // подключение открыто; выпуск после выключения снова проходит согласие.
    const devSession = this.devSessions?.isActive(packageId) ?? false;
    if (!devSession && !(await this.consents.admit(packageId, declared, version))) {
      throw DomainError.conflict('APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED', { package_id: packageId });
    }
    this.registries.assertFederationAvailable?.(packageId, registriesPayload);
    const issued = await this.grants.issue(packageId, declared);
    await this.registries.declare(packageId, registriesPayload);
    return { token: issued.token, ports: issued.ports, chain_actions: issued.chainActions };
  }

  /**
   * Новая версия прошла проверку здоровья (487-54): ключ прежней версии
   * больше не принимается.
   */
  @Post(':scope/:name/commit')
  @HttpCode(200)
  async commit(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ ok: true }> {
    this.assertService(secret);
    await this.grants.commit(packageIdOf(scope, name));
    return { ok: true };
  }

  /**
   * Новая версия не встала (487-54): заявка и реестры ядра возвращаются к
   * прежней версии, её контейнер снова работает прежним ключом.
   */
  @Post(':scope/:name/rollback')
  @HttpCode(200)
  async rollback(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ restored: boolean }> {
    this.assertService(secret);
    const packageId = packageIdOf(scope, name);
    const restored = await this.grants.rollback(packageId);
    if (restored) await this.registries.declare(packageId, restored.registries);
    return { restored: restored !== undefined };
  }

  /** Стереть заявку пакета: приложение снято, его токен больше не принимается. */
  @Delete(':scope/:name')
  @HttpCode(200)
  async revoke(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ ok: true }> {
    this.assertService(secret);
    const packageId = packageIdOf(scope, name);
    await this.registries.withdraw(packageId);
    await this.grants.revoke(packageId);
    return { ok: true };
  }
}

/**
 * Сигнал оркестратора о ходе установки (04.12.2026): шаг установки сменился,
 * установка кончилась или не удалась. Ядро пересылает столу сигнал ленты —
 * страница приложения перечитывает витрину и показывает ход обновления без
 * перезахода. Данных в сигнале нет: ход стол читает витриной.
 */
@Controller('v1/internal/app-install-progress')
export class AppInstallProgressController {
  constructor(
    private readonly config: ConfigService,
    private readonly live: DeveloperLiveFeedService,
  ) {}

  /** @throws DomainError `APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY` — вызов не от сервиса узла. */
  @Post(':scope/:name')
  @HttpCode(200)
  async changed(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ ok: true }> {
    assertNodeService(this.config, secret);
    await this.live.installProgressChanged(packageIdOf(scope, name));
    return { ok: true };
  }
}

/** `voskhod` + `exampleapp` → `@voskhod/exampleapp`; «собака» в адресе необязательна. */
function packageIdOf(scope: string, name: string): string {
  return `${scope.startsWith('@') ? scope : `@${scope}`}/${name}`;
}
