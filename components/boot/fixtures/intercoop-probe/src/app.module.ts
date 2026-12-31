import { Module } from '@nestjs/common';
import {
  ExtensionFederationModule,
  ExtensionPortsModule,
  HealthController,
} from '@coopenomics/extension-sdk';
import {
  IntercoopHooksModule,
  IntercoopPortsModule,
} from '@coopenomics/extension-sdk/federation';
import { ProbeDatabaseService } from './probe-database.service';
import { ProbeGraphqlResolver } from './probe-graphql.resolver';
import { ProbeHooksService } from './probe-hooks.service';
import { ProbePublicController } from './probe-public.controller';

const coreUrl = process.env.CORE_PORTS_URL ?? 'http://core-ports:8090';
const coreToken = process.env.CORE_PORTS_TOKEN ?? '';
const inboundToken = process.env.APP_PORTS_INBOUND_TOKEN ?? '';

@Module({
  imports: [
    ExtensionFederationModule.forRoot({ path: '/v1/graphql', introspection: true }),
    ExtensionPortsModule.forRoot({
      coreUrl,
      token: coreToken,
      ports: ['document'],
      timeoutMs: 30_000,
    }),
    IntercoopPortsModule.forRoot({
      coreUrl,
      token: coreToken,
      timeoutMs: 30_000,
    }),
    IntercoopHooksModule.forRoot({
      inboundToken,
      provider: ProbeHooksService,
    }),
  ],
  controllers: [HealthController, ProbePublicController],
  providers: [ProbeDatabaseService, ProbeHooksService, ProbeGraphqlResolver],
})
export class ProbeAppModule {}
