import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Query, Resolver } from '@nestjs/graphql';
import { createHash } from 'node:crypto';
import {
  SOVIET_ROBOT_APP_PORT_NAME,
  type ISovietRobotPort,
  type InnerRobotDecisionRequest,
  type InnerRobotDecisionResult,
} from '@coopenomics/innercoop';
import {
  AppPortsProviderModule,
  ExtensionFederationModule,
  HealthController,
} from '@coopenomics/extension-sdk';

/**
 * Минимальный контейнерный провайдер порта `soviet-robot` для транзитного
 * кооператива `coopc` на стенде three-coop (FR23, 99D-11).
 */
@Injectable()
class TransitSovietRobotService implements ISovietRobotPort {
  async isEnabled(): Promise<boolean> {
    return true;
  }

  async requestDecision(input: InnerRobotDecisionRequest): Promise<InnerRobotDecisionResult> {
    const txHash = createHash('sha256')
      .update(`${input.coopname}:${input.decision_type}:${input.decision_hash}:${input.username}`)
      .digest('hex');
    return {
      outcome: 'authorized',
      tx_hash: txHash,
      detail: `Transit decision ${input.decision_type} auto-authorized by soviet-robot on ${input.coopname}`,
    };
  }
}

@Resolver()
class RobotHealthResolver {
  @Query(() => String, { name: 'sovietRobotProbeStatus' })
  sovietRobotProbeStatus(): string {
    return `ok:${process.env.COOPNAME ?? 'coopc'}`;
  }
}

@Module({
  imports: [
    ExtensionFederationModule.forRoot({ path: '/v1/graphql', introspection: true }),
    AppPortsProviderModule.forRoot({
      inboundToken: process.env.APP_PORTS_INBOUND_TOKEN ?? '',
      ports: [
        {
          port: SOVIET_ROBOT_APP_PORT_NAME,
          methods: ['isEnabled', 'requestDecision'],
          provider: TransitSovietRobotService,
        },
      ],
    }),
  ],
  controllers: [HealthController],
  providers: [TransitSovietRobotService, RobotHealthResolver],
})
class SovietRobotProbeModule {}

async function bootstrap() {
  const app = await NestFactory.create(SovietRobotProbeModule, { logger: ['error', 'warn', 'log'] });
  const port = Number(process.env.SUBGRAPH_PORT ?? 3012);
  await app.listen(port, '0.0.0.0');
  console.log(`[soviet-robot-probe] listening on 0.0.0.0:${port} (coop=${process.env.COOPNAME ?? 'coopc'})`);
}

bootstrap().catch((err) => {
  console.error('[soviet-robot-probe] fatal:', err);
  process.exit(1);
});
