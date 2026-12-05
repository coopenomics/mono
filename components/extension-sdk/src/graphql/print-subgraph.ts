/**
 * Схема подграфа приложения в стандартный вывод — для проверки выпуска.
 *
 *   node node_modules/@coopenomics/extension-sdk/dist/graphql/print-subgraph.js \
 *     dist/app.module.js [AppModule]
 *
 * Dockerfile бэкенда приложения запускает его при сборке образа и пишет схему
 * в `dist/subgraph.graphql`; выпуск `app-kit` читает этот файл из образа. В
 * образе те же зависимости, что на узле. Схема выводится между строками
 * `SUBGRAPH_SDL_BEGIN` и `SUBGRAPH_SDL_END`: модули приложения при загрузке
 * могут писать в консоль, и граница отделяет схему от их вывода.
 */
import 'reflect-metadata';
import { resolve } from 'node:path';
import { buildSubgraphSdl, collectResolvers } from './subgraph-sdl';

export const SUBGRAPH_SDL_BEGIN = '-----SUBGRAPH_SDL_BEGIN-----';
export const SUBGRAPH_SDL_END = '-----SUBGRAPH_SDL_END-----';

/** Заглушки окружения узла на время печати схемы. */
const PRINT_ENV: Record<string, string> = {
  SUBGRAPH_PORT: '4000',
  COOPNAME: 'schemaprint',
  CORE_PORTS_URL: 'http://core-ports.invalid',
  CORE_PORTS_TOKEN: 'schema-print',
  APP_PORTS_URL: 'http://core-ports.invalid',
  APP_PORTS_TOKEN: 'schema-print',
  APP_PORTS_INBOUND_TOKEN: 'schema-print',
  DATABASE_URL: 'postgres://schema-print.invalid/schema',
  JWT_SECRET: 'schema-print',
};

async function main(): Promise<void> {
  const [file, exportName = 'AppModule'] = process.argv.slice(2);
  if (!file) throw new Error('не задан файл корневого модуля приложения (dist/app.module.js)');
  // Модуль приложения при загрузке проверяет окружение, которое оркестратор
  // выдаёт на узле (`loadExtensionConfig` SDK и проверки самого приложения:
  // порт, кооператив, адреса портов ядра). Схема от этих значений не зависит:
  // службы не создаются, соединений нет. Вне узла подставляются заглушки,
  // заданные значения не трогаются.
  for (const [name, value] of Object.entries(PRINT_ENV)) process.env[name] ||= value;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = require(resolve(file)) as Record<string, unknown>;
  const root = loaded[exportName];
  if (!root) throw new Error(`в ${file} нет экспорта ${exportName}`);
  const resolvers = await collectResolvers(root);
  if (resolvers.length === 0) throw new Error(`в модулях ${exportName} нет резолверов GraphQL`);
  const sdl = await buildSubgraphSdl(resolvers, { requireFrom: resolve(file) });
  // Запись в канал асинхронна: `process.exit` до её конца обрезал вывод на
  // 64 КБ (схема «Кооперативного участка», 03.12.2026). Выход — после записи.
  await new Promise<void>((done, fail) =>
    process.stdout.write(`${SUBGRAPH_SDL_BEGIN}\n${sdl}${SUBGRAPH_SDL_END}\n`, (err) => (err ? fail(err) : done())),
  );
}

if (require.main === module) {
  main()
    // Модули приложения при загрузке могут открыть соединения; схема уже
    // выведена, ждать их закрытия незачем.
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      process.stderr.write(`print-subgraph: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
