/**
 * Клиентские прокси исходящих портов Федерации v4.0 (`federation.sync`,
 * `federation.route`, `federation.clearing`) для контейнерных приложений каталога.
 *
 * Все вызовы идут через существующий шлюз портов ядра
 * `POST /v1/internal/ports/:port/:method` с токеном приложения `apt_…` —
 * приватные ключи узла в контейнер не передаются (FR38, NFR11).
 */
import { DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import type {
  IFederationClearingPort,
  IFederationRoutePort,
  IFederationSyncPort,
} from '@coopenomics/intercoop';
import { CorePortsClient } from '../ports/core-ports.client';

export const FEDERATION_REMOTE_PORT_TOKENS = {
  'federation.sync': Symbol.for('Intercoop.Port.Sync'),
  'federation.route': Symbol.for('Intercoop.Port.Route'),
  'federation.clearing': Symbol.for('Intercoop.Port.Clearing'),
} as const;

export type FederationRemotePortName = keyof typeof FEDERATION_REMOTE_PORT_TOKENS;

export const FEDERATION_REMOTE_PORT_METHODS: Record<FederationRemotePortName, readonly string[]> = {
  'federation.sync': ['publishChange', 'listPeers'],
  'federation.route': ['reserve', 'commit', 'release', 'sendCommand'],
  'federation.clearing': ['recordObligation', 'getEdgeBalance', 'getConversionRate'],
};

function createFederationProxy<T extends object>(
  client: CorePortsClient,
  port: FederationRemotePortName,
): T {
  const target: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of FEDERATION_REMOTE_PORT_METHODS[port]) {
    target[method] = (...args: unknown[]) => client.call(port, method, args);
  }
  return Object.freeze(target) as T;
}

/** Клиентский прокси порта `federation.sync` (`FEDERATION_SYNC_PORT`). */
export function federationSyncPort(client: CorePortsClient): IFederationSyncPort {
  return createFederationProxy<IFederationSyncPort>(client, 'federation.sync');
}

/** Клиентский прокси порта `federation.route` (`FEDERATION_ROUTE_PORT`). */
export function federationRoutePort(client: CorePortsClient): IFederationRoutePort {
  return createFederationProxy<IFederationRoutePort>(client, 'federation.route');
}

/** Клиентский прокси порта `federation.clearing` (`FEDERATION_CLEARING_PORT`). */
export function federationClearingPort(client: CorePortsClient): IFederationClearingPort {
  return createFederationProxy<IFederationClearingPort>(client, 'federation.clearing');
}

export interface IntercoopPortsModuleOptions {
  /** Адрес входа портов ядра (`CORE_PORTS_URL`). */
  coreUrl: string;
  /** Токен приложения (`CORE_PORTS_TOKEN`, префикс `apt_…`). */
  token: string;
  /** Какие порты федерации зарегистрировать; по умолчанию — все три. */
  ports?: readonly FederationRemotePortName[];
  /** Предел ожидания вызова, мс. */
  timeoutMs?: number;
}

const ALL_FEDERATION_PORTS: readonly FederationRemotePortName[] = [
  'federation.sync',
  'federation.route',
  'federation.clearing',
];

/**
 * Автономный модуль исходящих портов федерации для контейнерного приложения.
 *
 * ```ts
 * IntercoopPortsModule.forRoot({
 *   coreUrl: cfg.corePortsUrl,
 *   token: cfg.corePortsToken,
 * })
 * // в сервисе приложения:
 * constructor(@Inject(FEDERATION_ROUTE_PORT) private readonly route: IFederationRoutePort) {}
 * ```
 */
@Global()
@Module({})
export class IntercoopPortsModule {
  static forRoot(options: IntercoopPortsModuleOptions): DynamicModule {
    const client = new CorePortsClient({
      baseUrl: options.coreUrl,
      token: options.token,
      timeoutMs: options.timeoutMs,
    });
    const selected = options.ports ?? ALL_FEDERATION_PORTS;
    const providers: Provider[] = selected.map((port) => ({
      provide: FEDERATION_REMOTE_PORT_TOKENS[port],
      useValue: createFederationProxy(client, port),
    }));
    return {
      module: IntercoopPortsModule,
      providers,
      exports: providers.map((p) => (p as { provide: unknown }).provide) as any,
    };
  }
}
