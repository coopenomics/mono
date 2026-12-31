/**
 * Шлюз контейнерных приложений для Федерации v4.0 (99D-4):
 * - регистрация `federation.{sync,route,clearing}` и расширенного `document` в `REMOTE_PORTS`;
 * - согласие председателя `apps_rights_consents` для `coopenomics.federation`;
 * - обратная совместимость приложений без `coopenomics.federation`;
 * - связка `app → packageId` в `AppRegistriesService`;
 * - `IntercoopAppHooksDispatcher` с жёсткими таймаутами (`500 мс` reserve, `15 000 мс` commit/transitCommit).
 */
import { HttpException } from '@nestjs/common';
import { DomainError, configurePlatformSettings } from '@coopenomics/extension-kit';
import {
  INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
  INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS,
  INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
  IntercoopChangeOp,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  type IFederationClearingPort,
  type IFederationRoutePort,
  type IFederationSyncPort,
} from '@coopenomics/intercoop';
import { REMOTE_PORTS } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';
import { RemotePortsService } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.service';
import { AppPortGrantsService } from '~/extensions/apps-catalog-proxy/application/services/app-port-grants.service';
import { AppRightsConsentService } from '~/extensions/apps-catalog-proxy/application/services/app-rights-consent.service';
import { AppRegistriesService } from '~/extensions/apps-catalog-proxy/application/services/app-registries.service';
import { AppPortGrantsController, AppPortsController } from '~/extensions/apps-catalog-proxy/application/controllers/app-ports.controller';
import {
  IntercoopAppHooksDispatcher,
  resolveIntercoopRouteTimeoutMs,
} from '~/extensions/apps-catalog-proxy/application/services/intercoop-hooks.dispatcher';
import {
  AppPortCallError,
  AppPortNotConnectedError,
} from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { AppDevSessionService } from '~/extensions/apps-catalog-proxy/application/services/app-dev-session.service';
import type { AppPortGrantRecord } from '~/extensions/apps-catalog-proxy/infrastructure/records/app-port-grant.record';

configurePlatformSettings({ coopname: 'coopa', blockchain: {} } as any);

const PROBE_PKG = '@coopenomics/intercoop-probe';
const CHAIN_A = '11'.repeat(32);
const CHAIN_B = '22'.repeat(32);

function memoryStore<T extends { packageId: string }>() {
  const rows = new Map<string, T>();
  const match = (row: T, where: Partial<T>) =>
    Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v);
  return {
    rows,
    find: jest.fn(async () => [...rows.values()]),
    findOne: jest.fn(async (where: Partial<T>) => [...rows.values()].find((r) => match(r, where)) ?? null),
    insert: jest.fn(async (fields: T) => {
      rows.set(fields.packageId, { ...fields });
      return fields;
    }),
    update: jest.fn(async (where: Partial<T>, patch: Partial<T>) => {
      for (const row of rows.values()) if (match(row, where)) Object.assign(row, patch);
      return 1;
    }),
    delete: jest.fn(async (where: Partial<T>) => {
      for (const [k, row] of rows) if (match(row, where)) rows.delete(k);
      return 1;
    }),
  };
}

function makeRemotePortsService(overrides?: {
  sync?: IFederationSyncPort;
  route?: IFederationRoutePort;
  clearing?: IFederationClearingPort;
  document?: Record<string, unknown>;
}) {
  return new RemotePortsService(
    (overrides?.document ?? { generate: jest.fn(), getByHash: jest.fn() }) as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { verify: jest.fn(() => null) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { isEnabled: jest.fn(async () => false) } as any,
    {} as any,
    {} as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    overrides?.sync,
    overrides?.route,
    overrides?.clearing,
  );
}

describe('шлюз контейнерных приложений Федерации v4.0 (99D-4)', () => {
  describe('REMOTE_PORTS и RemotePortsService', () => {
    it('REMOTE_PORTS содержит federation.sync, federation.route, federation.clearing и необязательные методы document', () => {
      expect(REMOTE_PORTS['federation.sync']).toEqual(['publishChange', 'listPeers']);
      expect(REMOTE_PORTS['federation.route']).toEqual(['reserve', 'commit', 'release', 'sendCommand']);
      expect(REMOTE_PORTS['federation.clearing']).toEqual(['recordObligation', 'getEdgeBalance', 'getConversionRate']);
      expect(REMOTE_PORTS.document).toContain('fetchFromPeer');
      expect(REMOTE_PORTS.document).toContain('countersignAsCoop');
    });

    it('happy: пробрасывает вызовы federation.{sync,route,clearing} при наличии гранта', async () => {
      const sync: IFederationSyncPort = {
        publishChange: jest.fn(async () => ({ seq: '1', payload_hash: 'a'.repeat(64), created_at: '2026-12-30T12:00:00.000Z' })),
        listPeers: jest.fn(async () => []),
      };
      const route: IFederationRoutePort = {
        reserve: jest.fn(async () => ({ hold_id: 'h-1' }) as any),
        commit: jest.fn(async () => ({ hold_id: 'h-1', committed: true, route_nodes: [], route_length: 1 })),
        release: jest.fn(async () => ({ hold_id: 'h-1', released: true })),
        sendCommand: jest.fn(async () => ({ command_id: 'c-1', accepted: true, route_nodes: [], route_length: 1 })),
      };
      const clearing: IFederationClearingPort = {
        recordObligation: jest.fn(async () => ({ edge_key: 'b'.repeat(64), seq: '1', ledger_chain_hash: 'c'.repeat(64) })),
        getEdgeBalance: jest.fn(async () => ({}) as any),
        getConversionRate: jest.fn(async () => ({ from_unit: 'RUB', to_unit: 'RUB', rate: '1', quoted_at: '', valid_until: '', oracle_source: 'identity' })),
      };

      const svc = makeRemotePortsService({ sync, route, clearing });
      const grant: AppPortGrantRecord = {
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync', 'federation.route', 'federation.clearing'],
        chainActions: [],
        registries: {
          federation: {
            app: 'probe',
            dtoVersions: ['1.0'],
            ports: ['federation.sync', 'federation.route', 'federation.clearing'],
            hooks: ['onSync', 'onRoute', 'onClearingEvent'],
          },
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await svc.call(grant, 'coopa', 'federation.sync', 'publishChange', [
        { app: 'probe', entity_type: 'item', entity_key: '1', op: IntercoopChangeOp.UPSERT, dto_version: '1.0', payload: { qty: '5' } },
      ]);
      expect(sync.publishChange).toHaveBeenCalledTimes(1);

      const rate = await svc.call(grant, 'coopa', 'federation.clearing', 'getConversionRate', [{ from_unit: 'RUB', to_unit: 'RUB' }]);
      expect((rate as { rate: string }).rate).toBe('1');
    });

    it('break: запрещает подмену чужого имени app или запись без декларации coopenomics.federation (NFR11)', async () => {
      const sync: IFederationSyncPort = { publishChange: jest.fn(), listPeers: jest.fn() };
      const route: IFederationRoutePort = {
        reserve: jest.fn(),
        commit: jest.fn(),
        release: jest.fn(),
        sendCommand: jest.fn(),
      };
      const svc = makeRemotePortsService({ sync, route });
      const probeGrant: AppPortGrantRecord = {
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync', 'federation.route'],
        chainActions: [],
        registries: {
          federation: { app: 'probe', dtoVersions: ['1.0'], ports: ['federation.sync', 'federation.route'], hooks: [] },
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await expect(
        svc.call(probeGrant, 'coopa', 'federation.sync', 'publishChange', [
          { app: 'marketplace', entity_type: 'offer', entity_key: '1', op: IntercoopChangeOp.UPSERT, dto_version: '1.0', payload: {} },
        ]),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_APP_INVALID, httpStatus: 403 });
      expect(sync.publishChange).not.toHaveBeenCalled();

      // Пакет без coopenomics.federation не может выполнять запись от чужого имени app.
      const undeclaredGrant: AppPortGrantRecord = { ...probeGrant, registries: null };
      await expect(
        svc.call(undeclaredGrant, 'coopa', 'federation.route', 'release', [{ hold_id: 'h-1', app: 'probe' }]),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_APP_INVALID, httpStatus: 403 });
      expect(route.release).not.toHaveBeenCalled();

      // ПДн отсекаются также на release.
      await expect(
        svc.call(probeGrant, 'coopa', 'federation.route', 'release', [{ hold_id: 'h-1', app: 'probe', phone: '+79990001122' }]),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });
      expect(route.release).not.toHaveBeenCalled();
    });

    it('break: отсекает анкетные ПДн пайщиков на границе шлюза до вызова движка (FR35, NFR10)', async () => {
      const sync: IFederationSyncPort = {
        publishChange: jest.fn(),
        listPeers: jest.fn(),
      };
      const svc = makeRemotePortsService({ sync });
      const grant: AppPortGrantRecord = {
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync'],
        chainActions: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await expect(
        svc.call(grant, 'coopa', 'federation.sync', 'publishChange', [
          { app: 'probe', payload: { buyer: { passport_number: '999999', firstName: 'Иван' } } },
        ]),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });
      expect(sync.publishChange).not.toHaveBeenCalled();
    });

    it('break: без подключения движка федерации или опциональных методов document возвращает 503 DomainError', async () => {
      const svc = makeRemotePortsService();
      const grant: AppPortGrantRecord = {
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync', 'document'],
        chainActions: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await expect(svc.call(grant, 'coopa', 'federation.sync', 'listPeers', [])).rejects.toMatchObject({
        code: 'APPS_CATALOG_PROXY_FEDERATION_PORT_UNAVAILABLE',
      });
      await expect(svc.call(grant, 'coopa', 'document', 'fetchFromPeer', [{ chain_id: CHAIN_B, account: 'coopb' }, 'a'.repeat(64)])).rejects.toMatchObject({
        code: 'APPS_CATALOG_PROXY_PORT_METHOD_UNAVAILABLE',
      });
    });

    it('break: ошибка INTERCOOP_* из шлюза отдаётся клиенту с HTTP-статусом и телом протокола', async () => {
      const grant: AppPortGrantRecord = {
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync'],
        chainActions: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const controller = new AppPortsController(
        { byToken: jest.fn(async () => grant) } as any,
        {
          call: jest.fn(async () => {
            throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN, 'ПДн запрещены');
          }),
        } as any,
      );

      try {
        await controller.call('Bearer apt_test', 'federation.sync', 'publishChange', {
          args: [{ app: 'probe', payload: { passport_number: '999' } }],
        });
        throw new Error('Ожидался HTTP-отказ шлюза');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpException).getStatus()).toBe(400);
        expect((err as HttpException).getResponse()).toMatchObject({
          code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN,
          retryable: false,
        });
      }
    });
  });

  describe('coopenomics.federation, согласия председателя и AppRegistriesService (app → packageId)', () => {
    function buildGateway() {
      const grantStore = memoryStore<AppPortGrantRecord>();
      const consentStore = memoryStore<any>();
      const grants = new AppPortGrantsService(grantStore as any);
      const consents = new AppRightsConsentService(consentStore as any);
      const registries = new AppRegistriesService(
        grantStore as any,
        { registerStep: jest.fn(), unregisterStepsByExtension: jest.fn() } as any,
        { registerDocuments: jest.fn(async () => undefined), unregisterByExtension: jest.fn(async () => undefined) } as any,
        {
          registerAgreement: jest.fn(),
          unregisterAgreement: jest.fn(),
          registerIntakeForm: jest.fn(),
          unregisterIntakeForm: jest.fn(),
          registerProgram: jest.fn(),
          unregisterProgram: jest.fn(),
        } as any,
        { findByName: jest.fn(async () => null) } as any,
      );
      const controller = new AppPortGrantsController(
        grants,
        consents,
        { get: (k: string) => (k === 'SERVER_SECRET' ? 'secret' : undefined) } as any,
        registries,
      );
      return { grantStore, grants, consents, registries, controller };
    }

    it('happy: требует согласие председателя на federation.* из coopenomics.federation и регистрирует app → packageId', async () => {
      const gw = buildGateway();
      const body = {
        ports: ['document'],
        chain_actions: [],
        version: '1.0.0',
        registries: {
          federation: {
            app: 'probe',
            dtoVersions: ['1.0'],
            ports: ['federation.sync', 'federation.route', 'federation.clearing'],
            hooks: ['onSync', 'onRoute', 'onClearingEvent'],
          },
        },
      };

      // Без согласия председателя — 409 APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED.
      await expect(gw.controller.issue('secret', 'coopenomics', 'intercoop-probe', body)).rejects.toMatchObject({
        code: 'APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED',
      });
      const pending = await gw.consents.byPackage(PROBE_PKG);
      expect(pending?.pendingPorts).toEqual(['document', 'federation.clearing', 'federation.route', 'federation.sync']);

      // После согласия председателя — выдаётся токен и фиксируется связка `probe → @coopenomics/intercoop-probe`.
      await gw.consents.grant(
        PROBE_PKG,
        { ports: ['document', 'federation.sync', 'federation.route', 'federation.clearing'], chainActions: [] },
        'chairman',
      );
      const issued = await gw.controller.issue('secret', 'coopenomics', 'intercoop-probe', body);
      expect(issued.ports).toEqual(['document', 'federation.clearing', 'federation.route', 'federation.sync']);
      expect(gw.registries.resolveFederationPackage('probe')).toBe(PROBE_PKG);
      expect(gw.registries.getFederationApp('probe')?.federation.dtoVersions).toEqual(['1.0']);

      // После снятия приложения связка удаляется.
      await gw.controller.revoke('secret', 'coopenomics', 'intercoop-probe');
      expect(gw.registries.resolveFederationPackage('probe')).toBeNull();
    });

    it('happy: обратная совместимость приложений без coopenomics.federation полностью сохранена', async () => {
      const gw = buildGateway();
      const legacyPkg = '@voskhod/legacyapp';
      await gw.consents.grant(legacyPkg, { ports: ['document'], chainActions: [] }, 'chairman');
      const issued = await gw.controller.issue('secret', 'voskhod', 'legacyapp', {
        ports: ['document'],
        chain_actions: [],
        version: '1.0.0',
      });
      expect(issued.ports).toEqual(['document']);
      expect(gw.registries.listFederationApps()).toEqual([]);
    });

    it('break: запрещает коллизию одного и того же federation.app между двумя разными пакетами', async () => {
      const gw = buildGateway();
      const pkgA = '@voskhod/app-a';
      const pkgB = '@voskhod/app-b';
      await gw.grantStore.insert({ packageId: pkgA, tokenHash: 'a', ports: [], chainActions: [], createdAt: new Date(), updatedAt: new Date() });
      await gw.grantStore.insert({ packageId: pkgB, tokenHash: 'b', ports: [], chainActions: [], createdAt: new Date(), updatedAt: new Date() });

      const fed = { federation: { app: 'probe', dtoVersions: ['1.0'], ports: ['federation.sync'], hooks: ['onSync'] } };
      await gw.registries.declare(pkgA, fed);
      await expect(gw.registries.declare(pkgB, fed)).rejects.toBeInstanceOf(DomainError);
      await expect(gw.registries.declare(pkgB, fed)).rejects.toMatchObject({
        code: 'APPS_CATALOG_PROXY_FEDERATION_APP_COLLISION',
      });
    });

    it('break: коллизия federation.app при выдаче заявки не оставляет лишний грант в БД', async () => {
      const gw = buildGateway();
      const body = {
        ports: [],
        chain_actions: [],
        version: '1.0.0',
        registries: {
          federation: { app: 'probe', dtoVersions: ['1.0'], ports: ['federation.sync'], hooks: ['onSync'] },
        },
      };
      await gw.consents.grant('@voskhod/app-a', { ports: ['federation.sync'], chainActions: [] }, 'chairman');
      await gw.consents.grant('@voskhod/app-b', { ports: ['federation.sync'], chainActions: [] }, 'chairman');

      await gw.controller.issue('secret', 'voskhod', 'app-a', body);
      await expect(gw.controller.issue('secret', 'voskhod', 'app-b', body)).rejects.toMatchObject({
        code: 'APPS_CATALOG_PROXY_FEDERATION_APP_COLLISION',
      });
      expect(gw.grantStore.rows.has('@voskhod/app-b')).toBe(false);
    });

    it('happy: режим разработки (AppDevSessionService) подхватывает порты из coopenomics.federation', () => {
      const dev = new AppDevSessionService({ get: () => undefined } as any);
      const session = dev.open('coopenomics', 'intercoop-probe', {
        coopenomics: {
          ports: ['document'],
          federation: {
            app: 'probe',
            dtoVersions: ['1.0'],
            ports: ['federation.sync', 'federation.route'],
            hooks: ['onSync', 'onRoute'],
          },
        },
      });
      expect(session.ports).toEqual(['document', 'federation.route', 'federation.sync']);
    });

    it('happy: восстанавливает связки app → packageId при запуске контроллера (onModuleInit)', async () => {
      const gw = buildGateway();
      await gw.grantStore.insert({
        packageId: PROBE_PKG,
        tokenHash: 'h',
        ports: ['federation.sync'],
        chainActions: [],
        registries: { federation: { app: 'probe', dtoVersions: ['1.0'], ports: ['federation.sync'], hooks: ['onSync'] } },
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await gw.registries.onModuleInit();
      expect(gw.registries.resolveFederationPackage('probe')).toBe(PROBE_PKG);
    });

    it('break: коллизия app в сохранённых заявках не роняет запуск контроллера', async () => {
      const gw = buildGateway();
      const now = new Date();
      const federation = { app: 'probe', dtoVersions: ['1.0'], ports: ['federation.sync'], hooks: ['onSync'] };
      await gw.grantStore.insert({
        packageId: '@voskhod/app-a',
        tokenHash: 'a',
        ports: ['federation.sync'],
        chainActions: [],
        registries: { federation },
        createdAt: now,
        updatedAt: now,
      });
      await gw.grantStore.insert({
        packageId: '@voskhod/app-b',
        tokenHash: 'b',
        ports: ['federation.sync'],
        chainActions: [],
        registries: { federation },
        createdAt: now,
        updatedAt: now,
      });
      await expect(gw.registries.onModuleInit()).resolves.toBeUndefined();
      expect(gw.registries.resolveFederationPackage('probe')).toBe('@voskhod/app-a');
    });
  });

  describe('IntercoopAppHooksDispatcher', () => {
    it('happy: вызывает callAppPort("intercoop-hooks", method, [payload], packageId, timeoutMs) с точными таймаутами', async () => {
      const callAppPort = jest.fn(async () => ({ ok: true }));
      const registries = { resolveFederationPackage: jest.fn((app: string) => (app === 'probe' ? PROBE_PKG : null)) };
      const dispatcher = new IntercoopAppHooksDispatcher({ callAppPort } as any, registries as any);

      const reservePayload = {
        kind: 'reserve' as const,
        hold_id: 'h-1',
        app: 'probe',
        initiator: { chain_id: CHAIN_A, account: 'coopa' },
        route_nodes: [
          { chain_id: CHAIN_A, account: 'coopa' },
          { chain_id: CHAIN_B, account: 'coopb' },
        ],
        route_length: 1,
        resource_key: 'item-1',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        expires_at: '2026-12-30T12:10:00.000Z',
      };
      expect(resolveIntercoopRouteTimeoutMs(reservePayload)).toBe(500);
      await dispatcher.dispatchRoute('probe', reservePayload);
      expect(callAppPort).toHaveBeenLastCalledWith(
        'intercoop-hooks',
        'onRoute',
        [reservePayload],
        PROBE_PKG,
        INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
      );

      const transitPayload = {
        kind: 'transitCommit' as const,
        hold_id: 'h-1',
        app: 'probe',
        route_nodes: reservePayload.route_nodes,
        route_length: 1,
        from_peer: { chain_id: CHAIN_A, account: 'coopa' },
        to_peer: { chain_id: CHAIN_B, account: 'coopb' },
        amount: { amount: '100.0000', unit: 'RUB' },
        proof: {},
      };
      await dispatcher.dispatchRoute('probe', transitPayload);
      expect(callAppPort).toHaveBeenLastCalledWith(
        'intercoop-hooks',
        'onRoute',
        [transitPayload],
        PROBE_PKG,
        INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
      );

      const commitPayload = {
        kind: 'commit' as const,
        hold_id: 'h-1',
        app: 'probe',
        route_nodes: reservePayload.route_nodes,
        route_length: 1,
        initiator: { chain_id: CHAIN_A, account: 'coopa' },
        amount: { amount: '100.0000', unit: 'RUB' },
        proof: {},
      };
      await dispatcher.dispatchRoute('probe', commitPayload);
      expect(callAppPort).toHaveBeenLastCalledWith(
        'intercoop-hooks',
        'onRoute',
        [commitPayload],
        PROBE_PKG,
        INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
      );

      const clearingPayload = {
        kind: 'linkStateChanged' as const,
        edge_key: 'a'.repeat(64),
        peer: { chain_id: CHAIN_B, account: 'coopb' },
        previous_status: IntercoopLinkStatus.ACTIVE,
        status: IntercoopLinkStatus.PAUSED,
        enabled_apps: ['probe'],
        changed_at: '2026-12-30T12:00:00.000Z',
      };
      await dispatcher.dispatchClearingEvent('probe', clearingPayload);
      expect(callAppPort).toHaveBeenLastCalledWith(
        'intercoop-hooks',
        'onClearingEvent',
        [clearingPayload],
        PROBE_PKG,
        INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS,
      );
    });

    it('break: незарегистрированное приложение, отключённый порт и таймаут возвращают типизированный IntercoopError', async () => {
      const callAppPort = jest.fn();
      const registries = { resolveFederationPackage: jest.fn((app: string) => (app === 'probe' ? PROBE_PKG : null)) };
      const dispatcher = new IntercoopAppHooksDispatcher({ callAppPort } as any, registries as any);

      await expect(
        dispatcher.dispatchRoute('unknown', { kind: 'release', hold_id: 'h-1', app: 'unknown' }),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_APP_NOT_REGISTERED });

      await expect(
        dispatcher.dispatchRoute('probe', {
          kind: 'release',
          hold_id: 'h-1',
          app: 'probe',
          reason: 'отмена',
          metadata: { phone: '+79990001122' },
        } as any),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });
      expect(callAppPort).not.toHaveBeenCalled();

      callAppPort.mockRejectedValueOnce(new AppPortNotConnectedError('intercoop-hooks'));
      await expect(
        dispatcher.dispatchRoute('probe', { kind: 'release', hold_id: 'h-1', app: 'probe' }),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOOK_UNAVAILABLE });

      const timeoutErr = new AppPortCallError('timeout of 500ms exceeded', { code: 'ECONNABORTED' });
      callAppPort.mockRejectedValueOnce(timeoutErr);
      try {
        await dispatcher.dispatchRoute('probe', { kind: 'release', hold_id: 'h-1', app: 'probe' });
        throw new Error('Ожидался IntercoopError');
      } catch (err) {
        expect(err).toBeInstanceOf(IntercoopError);
        expect((err as IntercoopError).code).toBe(IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT);
      }

      callAppPort.mockRejectedValueOnce(
        new AppPortCallError('Остаток недоступен', {
          code: IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
          status: 409,
          params: { resource_key: 'item-1' },
          retryable: false,
        }),
      );
      try {
        await dispatcher.dispatchRoute('probe', { kind: 'release', hold_id: 'h-1', app: 'probe' });
        throw new Error('Ожидался IntercoopError');
      } catch (err) {
        expect(err).toBeInstanceOf(IntercoopError);
        expect((err as IntercoopError).code).toBe(IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE);
        expect((err as IntercoopError).httpStatus).toBe(409);
        expect((err as IntercoopError).params).toEqual({ resource_key: 'item-1' });
        expect((err as IntercoopError).retryable).toBe(false);
      }
    });
  });
});
