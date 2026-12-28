import {
  Controller,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Body,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { DomainError, HttpJwtAuthGuard, OptionalHttpJwtAuthGuard } from '@coopenomics/extension-kit';
import {
  BRANCH_PORT,
  DOCUMENT_PORT,
  INTEGRATION_SETTINGS_PORT,
  type IBranchPort,
  type IDocumentPort,
  type IIntegrationSettingsPort,
  type InnerGeneratedDocument,
  type ISignedDocument,
} from '@coopenomics/innercoop';
import {
  AppsCatalogHttpService,
  type InstalledFrontendMeta,
} from '../../infrastructure/apps-catalog-http.service';
import { AppSessionService } from '../services/app-session.service';
import { AppPackageGrantsService } from '../services/app-package-grants.service';
import { AppFrameCapabilitiesService } from '../services/app-frame-capabilities.service';
import { AppSilentSignService } from '../services/app-silent-sign.service';
import { documentBranchOf, mayReadAppDocument } from '../services/app-document-access';
import { CatalogAppsStateService } from '../services/catalog-apps-state.service';
import { AppPortGrantsService } from '../services/app-port-grants.service';
import { MemberTransactService, type MemberTransactSummary } from '../services/member-transact.service';
import { APPS_DEV_VERSION, AppDevSessionService } from '../services/app-dev-session.service';

const NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Хэш документа: sha256 в шестнадцатеричной записи. */
const DOCUMENT_HASH_REGEX = /^[a-fA-F0-9]{64}$/;

/**
 * Службы, клиент которых стол показывает на месте страницы приложения по
 * команде моста `embed` (решение владельца 02.12.2026, 487-42), и поле
 * адреса клиента в настройке службы. Чужое веб-приложение в изолированной
 * рамке не работает: у рамки нет хранилища, камеры и микрофона.
 */
const EMBEDDABLE_CLIENTS: Readonly<Record<string, string>> = { matrix: 'client_url' };
/** Имя службы в адресе запроса. */
const SERVICE_REGEX = /^[a-z][a-z0-9_]{0,31}$/;

/**
 * Story 9.4.b → E12-3 — доставка install.js remote-расширений desktop'у.
 *
 * Источник — volume-кэш orchestrator'а контура (E12-2): только пакеты,
 * реально установленные у кооператива (подписка активна, sha256 install.js
 * сверен orchestrator'ом с декларацией манифеста). Заголовки
 * `X-Install-Script-Sha256` / `X-Package-Version` пробрасываются —
 * desktop сверяет sha256 перед eval.
 *
 * Защищён HTTP JWT — пайщик должен быть залогинен в свой кооператив. Гостю
 * открыты два чтения (09.12.2026): список фронтов и их сценарии установки —
 * по ним стол показывает гостевые страницы приложений (`guest` в описателе).
 * Остальные ручки требуют входа, гард стоит у каждой.
 * Orchestrator наружу не торчит (docker-сеть), admin-ключи в браузер
 * не утекают.
 *
 * Degraded fallback: без ORCHESTRATOR_URL (dev-стенд без federation-профиля)
 * install.js берётся по-старому напрямую из catalog-operator — без фильтра
 * установленности и без sha-заголовков.
 *
 * Endpoints:
 *   `GET /v1/apps-catalog/install/:scope/:name` → 200 text/javascript | 404
 *   `GET /v1/apps-catalog/installed-frontends`  → 200 {items: [...]}
 */
@Controller('v1/apps-catalog')
export class AppsCatalogInstallScriptController {
  constructor(
    private readonly catalog: AppsCatalogHttpService,
    private readonly state: CatalogAppsStateService,
    private readonly sessions: AppSessionService,
    private readonly grants: AppPortGrantsService,
    @Inject(DOCUMENT_PORT) private readonly documents: IDocumentPort,
    @Inject(INTEGRATION_SETTINGS_PORT) private readonly integrations: IIntegrationSettingsPort,
    private readonly memberTransact: MemberTransactService,
    private readonly packageGrants: AppPackageGrantsService,
    private readonly frameCapabilities: AppFrameCapabilitiesService,
    private readonly silentSign: AppSilentSignService,
    // Модульные тесты контроллера собирают его без режима разработки.
    private readonly devSessions?: AppDevSessionService,
    @Optional() @Inject(BRANCH_PORT) private readonly branches?: IBranchPort,
  ) {}

  /** Доступ к документу приложения: названный пайщик, совет или доверенный участка из meta.braname. */
  private async mayReadDocument(
    user: { username?: unknown; role?: unknown } | undefined,
    meta: unknown,
  ): Promise<boolean> {
    if (mayReadAppDocument(user, meta)) return true;
    const username = typeof user?.username === 'string' ? user.username : '';
    const ref = username && this.branches ? documentBranchOf(meta) : null;
    if (!ref) return false;
    const branch = await this.branches!.getBranch(ref.coopname, ref.braname).catch(() => null);
    if (!branch) return false;
    return branch.trustee === username || (Array.isArray(branch.trusted) && branch.trusted.includes(username));
  }

  /**
   * Фронты, которые рабочий стол грузит: получены оркестратором и не
   * выключены на узле. Выключенное приложение остаётся в кэше и в подписке,
   * но на стол не попадает — как выключенное встроенное расширение.
   */
  @UseGuards(OptionalHttpJwtAuthGuard)
  @Get('installed-frontends')
  async installedFrontends(
    @Req() req?: { user?: { username?: unknown; role?: unknown; status?: unknown } },
  ): Promise<{ items: InstalledFrontendMeta[] }> {
    const user = req?.user;
    const [installed, disabled] = await Promise.all([this.catalog.listInstalledFrontends(), this.state.disabledPackageIds()]);
    // Приложение из исходников (`app-kit dev`) заменяет выпуск на столе.
    const items = this.devSessions ? this.devSessions.overlay(installed) : installed;
    // Права пайщика на страницы приложения-наследника (487-46): стол рамки
    // открывает страницу по праву из таблицы прав приложения.
    const requester = {
      username: typeof user?.username === 'string' ? user.username : undefined,
      userRole: user?.role === undefined ? undefined : String(user.role),
      userStatus: user?.status === undefined ? undefined : String(user.status),
    };
    const enabled = items.filter((item) => !disabled.has(item.packageId));
    return {
      // Права рамки (карта): стол передаёт рамке ключ службы только по ним.
      items: await Promise.all(
        enabled.map(async (item) => ({
          ...item,
          grants: await this.packageGrants.grantsFor(item.packageId, requester),
          frameCapabilities: await this.frameCapabilities.capabilitiesOf(item.packageId),
        })),
      ),
    };
  }

  /**
   * Токен пайщика для бэкенда одного приложения каталога (487-18).
   *
   * Стол запрашивает его для изолированной рамки приложения и сам подставляет в
   * запросы рамки. Токен пайщика рамка не получает. Запрос межсервисным
   * секретом без пайщика отклоняется: токен выдаётся человеку, а не службе.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_SESSION_NO_MEMBER` — запрос без пайщика.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Post('app-session/:scope/:name')
  async appSession(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Req() req: { user?: { username?: unknown; role?: unknown; status?: unknown } },
  ): Promise<{ token: string; expires_at: string; username: string }> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name)) {
      throw new HttpException('Invalid package coordinates', HttpStatus.NOT_FOUND);
    }
    const username = req.user?.username;
    if (typeof username !== 'string' || username.length === 0) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_SESSION_NO_MEMBER');
    }
    const { token, expiresAt } = await this.sessions.issue(`@${scope}/${name}`, {
      username,
      role: String(req.user?.role ?? ''),
      status: String(req.user?.status ?? ''),
    });
    return { token, expires_at: expiresAt, username };
  }

  /**
   * Документ по хэшу — для окна подписи стола (487-18).
   *
   * Приложение в изолированной рамке называет столу только хэш документа.
   * Текст для показа пайщику стол берёт у ядра, а не у приложения: иначе
   * приложение показало бы один текст, а подписало другой.
   *
   * Документ видят только названные в нём и совет (находка Я5 аудита).
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_DOCUMENT_NOT_FOUND` — документа с таким хэшем ядро не формировало.
   * @throws DomainError `APPS_CATALOG_PROXY_APP_DOCUMENT_FORBIDDEN` — пайщик в документе не назван и не входит в совет.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Get('app-document/:hash')
  @Header('Cache-Control', 'no-store')
  async appDocument(
    @Param('hash') hash: string,
    @Req() req?: { user?: { username?: unknown; role?: unknown } },
  ): Promise<InnerGeneratedDocument> {
    if (!DOCUMENT_HASH_REGEX.test(hash)) {
      throw new HttpException('Invalid document hash', HttpStatus.NOT_FOUND);
    }
    const document = await this.documents.getByHash(hash.toUpperCase());
    if (document === null) {
      throw DomainError.notFound('APPS_CATALOG_PROXY_APP_DOCUMENT_NOT_FOUND', { hash });
    }
    if (!(await this.mayReadDocument(req?.user, document.meta))) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_DOCUMENT_FORBIDDEN', { hash });
    }
    return document;
  }

  /**
   * Подпись без окна (04.12.2026): стол спрашивает, подписать ли документ
   * пакета сразу. Ответ «да» — только при праве рамки `documents.sign` и
   * шаблоне, который пакет объявил своим; иначе стол показывает окно.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Get('app-document/:hash/silent-sign/:scope/:name')
  @Header('Cache-Control', 'no-store')
  async appDocumentSilentSign(
    @Param('hash') hash: string,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ allowed: boolean }> {
    if (!DOCUMENT_HASH_REGEX.test(hash) || !NAME_REGEX.test(scope) || !NAME_REGEX.test(name)) {
      throw new HttpException('Invalid document coordinates', HttpStatus.NOT_FOUND);
    }
    return { allowed: await this.silentSign.allowed(`@${scope}/${name}`, hash.toUpperCase()) };
  }

  /**
   * Документ для встречной подписи — команда моста `sign` с подписями прежних
   * подписантов (решение владельца 03.12.2026, 487-43). Подписанный документ
   * присылает стол со слов приложения, поэтому ядро его сверяет: тот же
   * документ, оригинал есть в реестре, подписи верны. Стол показывает текст
   * ядра и добавляет подпись пайщика следующей.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_COUNTERSIGN_MISMATCH` — подписи относятся к другому документу.
   * @throws DomainError `APPS_CATALOG_PROXY_APP_COUNTERSIGN_INVALID` — подписи или оригинал не сошлись.
   * @throws DomainError `APPS_CATALOG_PROXY_APP_DOCUMENT_FORBIDDEN` — пайщик в документе не назван и не входит в совет.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Post('app-document/:hash/countersign')
  @Header('Cache-Control', 'no-store')
  async appDocumentCountersign(
    @Param('hash') hash: string,
    @Body() body: { signed?: unknown },
    @Req() req?: { user?: { username?: unknown; role?: unknown } },
  ): Promise<{ document: InnerGeneratedDocument; signed: ISignedDocument }> {
    if (!DOCUMENT_HASH_REGEX.test(hash)) {
      throw new HttpException('Invalid document hash', HttpStatus.NOT_FOUND);
    }
    const value = hash.toUpperCase();
    const signed = body?.signed as ISignedDocument | undefined;
    if (!signed || typeof signed !== 'object' || String(signed.doc_hash ?? '').toUpperCase() !== value) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_APP_COUNTERSIGN_MISMATCH', { hash });
    }
    const validation = await this.documents.validateSigned(value, signed);
    const aggregate = validation.is_valid ? await this.documents.buildAggregate(signed) : null;
    const document = aggregate?.rawDocument ?? null;
    if (document === null) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_APP_COUNTERSIGN_INVALID', { hash });
    }
    if (!(await this.mayReadDocument(req?.user, document.meta))) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_DOCUMENT_FORBIDDEN', { hash });
    }
    return { document, signed };
  }

  /**
   * Проверка транзакции с аккаунта пайщика для команды моста `transact`
   * (487-49) и текст окна подписи. Действия присылает стол, а не рамка;
   * подписывает стол ключом пайщика только после этой проверки.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_MEMBER_TRANSACT_*` — см. {@link MemberTransactService.describe}.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Post('app-transact/:scope/:name')
  @Header('Cache-Control', 'no-store')
  async appTransact(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Body() body: { actions?: unknown; app?: unknown },
    @Req() req: { user?: { username?: unknown } },
  ): Promise<MemberTransactSummary> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name)) {
      throw new HttpException('Invalid package coordinates', HttpStatus.NOT_FOUND);
    }
    const username = req.user?.username;
    if (typeof username !== 'string' || username.length === 0) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_SESSION_NO_MEMBER');
    }
    const app = typeof body?.app === 'string' && body.app.length > 0 ? body.app.slice(0, 80) : `@${scope}/${name}`;
    return this.memberTransact.describe(`@${scope}/${name}`, username, app, body?.actions);
  }

  /**
   * Адрес клиента внешней службы для команды моста `embed` (487-42).
   *
   * Адрес называет ядро, а не приложение: приложение запрашивает только службу.
   * Клиент получает пакет, которому председатель выдал порт
   * `integration.<служба>` и который стоит в списке разрешённых служб узла.
   * Отказ и ненастроенная служба неразличимы снаружи — как у самого порта.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_EMBED_UNAVAILABLE` — клиента службы пакету не дать.
   */
  @UseGuards(HttpJwtAuthGuard)
  @Get('app-embed/:scope/:name/:service')
  @Header('Cache-Control', 'no-store')
  async appEmbed(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Param('service') service: string,
  ): Promise<{ url: string }> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name) || !SERVICE_REGEX.test(service)) {
      throw new HttpException('Invalid package coordinates', HttpStatus.NOT_FOUND);
    }
    const url = await this.embedClientUrl(`@${scope}/${name}`, service);
    if (url === null) {
      throw DomainError.notFound('APPS_CATALOG_PROXY_APP_EMBED_UNAVAILABLE', { service });
    }
    return { url };
  }

  /**
   * Адрес клиента службы для пакета либо null: служба показывается столом,
   * пакету выдан порт integration.<служба>, узел разрешил пакету службу и
   * адрес — http(s) без пробелов.
   */
  private async embedClientUrl(packageId: string, service: string): Promise<string | null> {
    if (!Object.prototype.hasOwnProperty.call(EMBEDDABLE_CLIENTS, service)) return null;
    const grant = await this.grants.byPackage(packageId);
    if (!grant?.ports.includes(`integration.${service}`)) return null;
    const settings = this.integrations.get<Record<string, unknown>>(packageId, service);
    const url = settings?.[EMBEDDABLE_CLIENTS[service]];
    return typeof url === 'string' && /^https?:\/\/[^\s]+$/.test(url) ? url : null;
  }

  @UseGuards(OptionalHttpJwtAuthGuard)
  @Get('install/:scope/:name')
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async execute(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name)) {
      throw new HttpException(
        'Invalid package coordinates',
        HttpStatus.NOT_FOUND,
      );
    }
    const dev = this.devSessions?.get(`@${scope}/${name}`);
    if (dev?.descriptor) {
      // Описатель из исходников: стол строит адрес рамки версии `dev`.
      res.setHeader('X-Package-Version', APPS_DEV_VERSION);
      res.status(HttpStatus.OK);
      return dev.descriptor;
    }
    if (this.catalog.orchestratorConfigured) {
      const installed = await this.catalog.fetchInstalledInstallScript(
        scope,
        name,
      );
      if (installed === null) {
        throw new HttpException(
          'frontend not installed',
          HttpStatus.NOT_FOUND,
        );
      }
      if (installed.sha256 !== null) {
        res.setHeader('X-Install-Script-Sha256', installed.sha256);
      }
      if (installed.version !== null) {
        res.setHeader('X-Package-Version', installed.version);
      }
      res.status(HttpStatus.OK);
      return installed.code;
    }
    // Degraded: прямой catalog-operator путь — без гарантий установленности.
    const code = await this.catalog.fetchInstallScript(scope, name);
    if (code === null) {
      throw new HttpException(
        'install.js not available',
        HttpStatus.NOT_FOUND,
      );
    }
    res.status(HttpStatus.OK);
    return code;
  }
}
