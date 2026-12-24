import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadAppConfig } from './config/app-config';
import { createOrchestratorDb } from './database/database.module';
import { runOrchestratorMigrations } from './database/migrations';
import { upsertSubgraph } from './gateway/subgraph-registry.service';

/**
 * Перед стартом Apollo Gateway применяем миграции схемы и записываем
 * core-subgraph в реестр, иначе IntrospectAndCompose упадёт с «пустой
 * registry».
 *
 * Делается отдельным соединением (минуя Nest DI), чтобы схема и запись
 * ядра точно были готовы ДО запуска GraphQLModule.forRootAsync.
 */
async function prepareDatabase(cfg: ReturnType<typeof loadAppConfig>) {
  const db = createOrchestratorDb(cfg.postgresUrl);
  try {
    const applied = await runOrchestratorMigrations(db);
    if (applied.length) {
      // eslint-disable-next-line no-console
      console.log(`[orchestrator] миграции схемы применены: ${applied.join(', ')}`);
    }
    await upsertSubgraph(db, 'core@coopback', 'monolith', cfg.coreSubgraphUrl);
  } finally {
    await db.destroy();
  }
}

/**
 * Ждём, пока ядро начнёт отвечать. Apollo Gateway при создании модуля один
 * раз опрашивает субграф ядра и при отказе роняет запуск. Ядро стартует
 * дольше оркестратора и перезапускается отдельно; под `nest start --watch`
 * упавший процесс сам не поднимается, и шлюз молча пропадает, пока nginx
 * отправляет запросы мимо него в ядро.
 */
async function waitForCore(url: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ __typename }' }),
      });
      if (res.ok) return;
    } catch {
      // ядро ещё не слушает порт — пробуем снова
    }
    const delayMs = Math.min(1000 * attempt, 10_000);
    if (attempt === 1 || attempt % 10 === 0) {
      // eslint-disable-next-line no-console
      console.log(`[orchestrator] ядро ${url} не отвечает, жду (попытка ${attempt})`);
    }
    // timing: backoff — повтор опроса ядра до его готовности при запуске
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

async function bootstrap() {
  const cfg = loadAppConfig();
  // Строка журнала — проверка стенда: флаг режима разработки подхвачен.
  if (cfg.appsDevMode) console.log('[orchestrator] режим разработки приложений включён (APPS_DEV_MODE=true)');
  await prepareDatabase(cfg);
  await waitForCore(cfg.coreSubgraphUrl);

  // Отладочные строки — только на стендах: в тестовой и основной сети сверка
  // схемы писала строку DEBUG каждую минуту, 1440 строк в сутки на узел
  // (06.12.2026). Уровни log/warn/error остаются.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: process.env.NODE_ENV === 'production' ? ['log', 'warn', 'error', 'fatal'] : undefined,
  });
  // GraphiQL-песочнице документации нужен доступ к шлюзу с домена документации.
  // Набор приложений у каждого кооператива свой, поэтому песочница берёт схему
  // интроспекцией выбранного endpoint; без CORS браузер её не прочитает.
  // Свой домен документации/стенда добавляется через GRAPHQL_CORS_ORIGINS.
  const docsOrigins = (
    process.env.GRAPHQL_CORS_ORIGINS ??
    'https://docs.blago.coop,https://docs-preview.blago.coop,https://coopenomics.github.io'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      const allowed =
        !origin ||
        docsOrigins.includes(origin) ||
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      callback(null, allowed);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
  });
  // Публичные запросы к приложениям (вебхуки внешних служб) — сырым телом:
  // подпись вебхука считается по байтам тела. Разбор подключён раньше
  // разбора JSON и забирает только эти адреса.
  app.useBodyParser('raw', {
    type: (req: { url?: string }) => (req.url ?? '').startsWith('/v1/internal/app-public/'),
    limit: '5mb',
  });
  // Запросы GraphQL шлюза — с пределом ядра (components/controller/src/app.ts):
  // карточки «Стола заказов» и фото гарантийного возврата идут base64 в
  // мутациях, до ~160 МБ. Предел Express по умолчанию — 100 КБ: предложение с
  // одной фотографией получало HTTP 413 (487-46, засев Blackbox 04.12.2026).
  app.useBodyParser('json', { limit: '160mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '160mb' });
  await app.listen(cfg.port);
  // eslint-disable-next-line no-console
  console.log(
    `[orchestrator] up at :${cfg.port} ` +
      `(coopname=${cfg.coopname}, core=${cfg.coreSubgraphUrl})`,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[orchestrator] failed to bootstrap:', err);
  process.exit(1);
});
