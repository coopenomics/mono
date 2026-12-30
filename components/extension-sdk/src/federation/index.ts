export {
  ExtensionFederationModule,
  type ExtensionFederationOptions,
} from './federation.module';

export {
  FEDERATION_REMOTE_PORT_METHODS,
  FEDERATION_REMOTE_PORT_TOKENS,
  IntercoopPortsModule,
  federationClearingPort,
  federationRoutePort,
  federationSyncPort,
  type FederationRemotePortName,
  type IntercoopPortsModuleOptions,
} from './intercoop-ports.client';

export {
  ALL_INTERCOOP_HOOK_METHODS,
  INTERCOOP_HOOKS_METADATA_KEY,
  INTERCOOP_HOOKS_PORT_NAME,
  IntercoopHooks,
  IntercoopHooksModule,
  getIntercoopHooksMetadata,
  intercoopHooksProvision,
  type IntercoopHooksDecoratorOptions,
  type IntercoopHooksModuleOptions,
} from './intercoop-hooks.provider';
