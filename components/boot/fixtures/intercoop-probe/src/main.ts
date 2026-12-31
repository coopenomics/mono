import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ProbeAppModule } from './app.module';
import { ProbeExceptionFilter } from './probe-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(ProbeAppModule, { logger: ['error', 'warn', 'log'] });
  app.useGlobalFilters(new ProbeExceptionFilter());
  const port = Number(process.env.SUBGRAPH_PORT ?? 3011);
  await app.listen(port, '0.0.0.0');
  console.log(`[intercoop-probe] listening on 0.0.0.0:${port} (coop=${process.env.COOPNAME ?? 'unknown'})`);
}

bootstrap().catch((err) => {
  console.error('[intercoop-probe] fatal:', err);
  process.exit(1);
});
