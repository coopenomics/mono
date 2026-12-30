import 'reflect-metadata';
import type { ModuleRef } from '@nestjs/core';
import { HttpException } from '@nestjs/common';
import { CorePortsClient } from '../ports/core-ports.client';
import { AppPortsProviderController } from '../ports/app-ports.provider';
import {
  ALL_INTERCOOP_HOOK_METHODS,
  FEDERATION_REMOTE_PORT_TOKENS,
  INTERCOOP_HOOKS_PORT_NAME,
  IntercoopHooks,
  IntercoopHooksModule,
  IntercoopPortsModule,
  federationClearingPort,
  federationRoutePort,
  federationSyncPort,
  getIntercoopHooksMetadata,
  intercoopHooksProvision,
} from './index';

describe('extension-sdk/federation — клиентские прокси портов и провайдер intercoop-hooks (99D-4)', () => {
  it('happy: клиентские прокси вызывают /v1/internal/ports/federation.* с токеном apt_…', async () => {
    const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ result: { ok: true } }), { status: 200 });
    };

    const client = new CorePortsClient({
      baseUrl: 'http://core-ports:8090',
      token: 'apt_test_token',
      fetchFn,
    });

    const sync = federationSyncPort(client);
    const route = federationRoutePort(client);
    const clearing = federationClearingPort(client);

    await sync.listPeers({ app: 'probe' });
    await route.release({ hold_id: 'h-1', app: 'probe' });
    await clearing.getConversionRate({ from_unit: 'RUB', to_unit: 'RUB' });

    expect(calls.map((c) => c.url)).toEqual([
      'http://core-ports:8090/v1/internal/ports/federation.sync/listPeers',
      'http://core-ports:8090/v1/internal/ports/federation.route/release',
      'http://core-ports:8090/v1/internal/ports/federation.clearing/getConversionRate',
    ]);
    expect(calls.every((c) => c.auth === 'Bearer apt_test_token')).toBe(true);
    expect(calls[0].body).toEqual({ args: [{ app: 'probe' }] });
  });

  it('happy: IntercoopPortsModule.forRoot регистрирует все 3 порта под токенами Symbol.for', () => {
    const mod = IntercoopPortsModule.forRoot({
      coreUrl: 'http://core-ports:8090',
      token: 'apt_test',
    });
    const tokens = (mod.exports ?? []) as symbol[];
    expect(tokens).toEqual([
      FEDERATION_REMOTE_PORT_TOKENS['federation.sync'],
      FEDERATION_REMOTE_PORT_TOKENS['federation.route'],
      FEDERATION_REMOTE_PORT_TOKENS['federation.clearing'],
    ]);
    expect(tokens[0]).toBe(Symbol.for('Intercoop.Port.Sync'));
    expect(tokens[1]).toBe(Symbol.for('Intercoop.Port.Route'));
    expect(tokens[2]).toBe(Symbol.for('Intercoop.Port.Clearing'));
  });

  it('happy: @IntercoopHooks + intercoopHooksProvision + IntercoopHooksModule регистрируют и исполняют intercoop-hooks', async () => {
    @IntercoopHooks({ app: 'probe', dtoVersions: ['1.0'] })
    class ProbeHooksService {
      async onSync(payload: { kind: string }) {
        return { applied: payload.kind === 'change' };
      }
      async onRoute(payload: { kind: string; hold_id?: string }) {
        return { ok: true, data: { kind: payload.kind, hold_id: payload.hold_id } };
      }
      async onClearingEvent() {
        return { acknowledged: true };
      }
    }

    expect(getIntercoopHooksMetadata(ProbeHooksService)).toEqual({
      app: 'probe',
      dtoVersions: ['1.0'],
      hooks: [...ALL_INTERCOOP_HOOK_METHODS],
    });

    const provision = intercoopHooksProvision(ProbeHooksService);
    expect(provision).toEqual({
      port: INTERCOOP_HOOKS_PORT_NAME,
      methods: ['onSync', 'onRoute', 'onClearingEvent'],
      provider: ProbeHooksService,
    });

    const mod = IntercoopHooksModule.forRoot({
      inboundToken: 'api_inbound_secret',
      provider: ProbeHooksService,
    });
    expect(mod.imports).toHaveLength(1);

    const impl = new ProbeHooksService();
    const ctrl = new AppPortsProviderController(
      { inboundToken: 'api_inbound_secret', ports: [provision] },
      { get: () => impl } as unknown as ModuleRef,
    );

    const res = await ctrl.call(
      'intercoop-hooks',
      'onRoute',
      { args: [{ kind: 'reserve', hold_id: 'h-42' }] },
      'Bearer api_inbound_secret',
    );
    expect(res).toEqual({ result: { ok: true, data: { kind: 'reserve', hold_id: 'h-42' } } });

    await expect(
      ctrl.call('intercoop-hooks', 'onRoute', { args: [] }, 'Bearer wrong'),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('break: AppPortsProviderController сохраняет типизированный отказ INTERCOOP_* (статус, код, params, retryable)', async () => {
    @IntercoopHooks({ app: 'probe', dtoVersions: ['1.0'] })
    class FailingHooksService {
      async onRoute(): Promise<never> {
        const err = Object.assign(new Error('Остаток уже зарезервирован'), {
          code: 'INTERCOOP_RESOURCE_UNAVAILABLE',
          httpStatus: 409,
          retryable: false,
          params: { resource_key: 'item-1' },
        });
        throw err;
      }
    }

    const provision = intercoopHooksProvision(FailingHooksService, ['onRoute']);
    const impl = new FailingHooksService();
    const ctrl = new AppPortsProviderController(
      { inboundToken: 'api_inbound_secret', ports: [provision] },
      { get: () => impl } as unknown as ModuleRef,
    );

    try {
      await ctrl.call('intercoop-hooks', 'onRoute', { args: [{ kind: 'reserve' }] }, 'Bearer api_inbound_secret');
      throw new Error('Ожидался HttpException');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(409);
      expect((err as HttpException).getResponse()).toEqual({
        code: 'INTERCOOP_RESOURCE_UNAVAILABLE',
        message: 'Остаток уже зарезервирован',
        params: { resource_key: 'item-1' },
        retryable: false,
      });
    }
  });
});
