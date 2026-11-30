import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadExtensionConfig, runAppMigrations } from '@coopenomics/extension-sdk';
import { AppModule } from './app.module';

async function bootstrap() {
  const cfg = loadExtensionConfig();
  // Своя база приложения: адрес задаёт оркестратор, если package.json
  // запрашивает её (coopenomics.backend.database). Схему создают файлы
  // migrations/*.sql — до подъёма приложения, иначе запросы упадут на
  // отсутствующих таблицах.
  if (cfg.databaseUrl) await runAppMigrations({ databaseUrl: cfg.databaseUrl });
  const app = await NestFactory.create(AppModule);
  await app.listen(cfg.subgraphPort);
  // eslint-disable-next-line no-console
  console.log(
    `[exampleapp] subgraph up at :${cfg.subgraphPort} (coopname=${cfg.coopname})`,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[exampleapp] bootstrap failed:', err);
  process.exit(1);
});
