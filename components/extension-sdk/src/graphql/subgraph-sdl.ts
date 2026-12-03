/**
 * Схема подграфа приложения — без запуска служб.
 *
 * Оркестратор узла сводит подграфы ядра и приложений в одну схему; конфликт
 * имён исключает приложение из схемы, и пайщик видит только «Запрос к
 * приложению не выполнен». Чтобы конфликт находился при выпуске, а не на
 * узле, издатель получает схему подграфа до установки. Её строит этот модуль:
 * резолверы берутся из дерева модулей приложения, схема — тем же
 * `GraphQLSchemaFactory`, что у драйвера федерации Nest, по метаданным
 * декораторов. Экземпляры служб не создаются: ни базы, ни шины, ни ядра
 * построение не требует.
 *
 * Вывод совпадает с тем, что драйвер федерации Nest отдаёт в
 * `_service { sdl }`: строка `@link` федерации 2 и схема с директивами
 * (`@shareable`, `@key`). Сведение проверяет `app-kit` (`check-subgraph.mjs`).
 */
import 'reflect-metadata';
import { createRequire } from 'node:module';
import { RESOLVER_TYPE_METADATA } from '@nestjs/graphql';
import { lexicographicSortSchema, specifiedDirectives, type GraphQLDirective, type GraphQLSchema } from 'graphql';
import { printSchemaWithDirectives } from '@graphql-tools/utils';

/**
 * Директивы федерации, которые драйвер Nest импортирует по умолчанию
 * (`TypeDefsFederation2Decorator`, `@nestjs/graphql` 12).
 */
const FEDERATION_LINK =
  'extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ' +
  '["@composeDirective", "@extends", "@external", "@inaccessible", "@interfaceObject", ' +
  '"@key", "@override", "@provides", "@requires", "@shareable", "@tag"])';

/** Класс модуля, динамический модуль, обещание модуля или `forwardRef`. */
type ModuleEntry = unknown;
type Ctor = abstract new (...args: never[]) => unknown;

function unwrapForwardRef(entry: ModuleEntry): ModuleEntry {
  if (entry && typeof entry === 'object' && 'forwardRef' in entry) {
    return (entry as { forwardRef: () => unknown }).forwardRef();
  }
  return entry;
}

function resolverOf(provider: unknown): Ctor | null {
  const cls =
    typeof provider === 'function'
      ? provider
      : provider && typeof provider === 'object' && 'useClass' in provider
        ? (provider as { useClass: unknown }).useClass
        : null;
  return typeof cls === 'function' && Reflect.hasMetadata(RESOLVER_TYPE_METADATA, cls) ? (cls as Ctor) : null;
}

/**
 * Резолверы из дерева модулей: провайдеры с метаданными `@Resolver`, в том
 * числе из динамических модулей (`forRoot`). Модули, которые подключаются
 * асинхронно, ожидаются. `hasMetadata`, а не `getMetadata`: у `@Resolver()`
 * без параметра значение метаданных `undefined`, но метаданные объявлены.
 */
export async function collectResolvers(root: ModuleEntry): Promise<Ctor[]> {
  const seen = new Set<unknown>();
  const found = new Set<Ctor>();
  const visit = async (raw: ModuleEntry): Promise<void> => {
    const entry = unwrapForwardRef(await raw);
    if (!entry || seen.has(entry)) return;
    seen.add(entry);
    let moduleClass: unknown = entry;
    let imports: unknown[] = [];
    let providers: unknown[] = [];
    if (typeof entry === 'object' && 'module' in entry) {
      const dynamic = entry as { module: unknown; imports?: unknown[]; providers?: unknown[] };
      moduleClass = dynamic.module;
      imports = dynamic.imports ?? [];
      providers = dynamic.providers ?? [];
    }
    if (typeof moduleClass !== 'function') return;
    imports = [...((Reflect.getMetadata('imports', moduleClass) as unknown[]) ?? []), ...imports];
    providers = [...((Reflect.getMetadata('providers', moduleClass) as unknown[]) ?? []), ...providers];
    for (const provider of providers) {
      const resolver = resolverOf(provider);
      if (resolver) found.add(resolver);
    }
    for (const next of imports) await visit(next);
  };
  await visit(root);
  return [...found];
}

/**
 * Схема подграфа по классам резолверов — в форме `_service { sdl }`.
 *
 * @param resolvers - классы резолверов
 * @param options.directives - свои директивы схемы (у ядра — `@auth`)
 */
/**
 * Печать схемы подграфа в форме `_service { sdl }`. Отдельно от построения:
 * ядро строит схему фабрикой своего экземпляра `@nestjs/graphql` и печатает
 * её этой функцией (`controller/scripts/generate-schema.ts`).
 */
export function printSubgraphSdl(schema: GraphQLSchema): string {
  return `${FEDERATION_LINK}\n\n${printSchemaWithDirectives(lexicographicSortSchema(schema))}\n`;
}

type NestCore = typeof import('@nestjs/core');
type NestGraphql = typeof import('@nestjs/graphql');

/**
 * Схема подграфа по классам резолверов.
 *
 * `requireFrom` — файл приложения, от которого разрешаются `@nestjs/core` и
 * `@nestjs/graphql`. Фабрика схемы обязана быть тем же экземпляром пакета,
 * что у декораторов приложения: другой экземпляр создаёт свой скаляр
 * `DateTime`, и схема падает с «multiple types named DateTime». Без
 * `requireFrom` пакеты берутся из окружения SDK.
 */
export async function buildSubgraphSdl(
  resolvers: Ctor[],
  options: { directives?: GraphQLDirective[]; requireFrom?: string } = {},
): Promise<string> {
  const load = options.requireFrom ? createRequire(options.requireFrom) : require;
  const { NestFactory } = load('@nestjs/core') as NestCore;
  const { GraphQLSchemaBuilderModule, GraphQLSchemaFactory } = load('@nestjs/graphql') as NestGraphql;
  const ctx = await NestFactory.createApplicationContext(GraphQLSchemaBuilderModule, { logger: false });
  try {
    const factory = ctx.get(GraphQLSchemaFactory);
    const schema = await factory.create(resolvers as unknown as Parameters<typeof factory.create>[0], {
      skipCheck: true,
      directives: [...specifiedDirectives, ...(options.directives ?? [])],
    });
    return printSubgraphSdl(schema);
  } finally {
    await ctx.close();
  }
}
