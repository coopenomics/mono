/**
 * Правило схемы приложения (`@coopenomics/extension-sdk/subgraph-rules`) и его
 * применение сборщиком схемы узла.
 *
 * 03.12.2026: «Кооперативный участок» 0.1.0 скопировал документные типы ядра
 * под теми же именами и выпал из схемы. Правило требует приставку по имени
 * пакета у собственных имён и форму ядра у общих типов; оркестратор
 * отказывает приложению с нарушением, не полагаясь на проверку издателя.
 */
import { appSchemaPrefix, checkAppSubgraph, SHARED_SCHEMA_TYPES } from '@coopenomics/extension-sdk/subgraph-rules';
import { IntrospectionSupergraphComposer, SubgraphRuleError } from './supergraph-composer.impl';

const LINK =
  'extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key", "@shareable"])';

const CORE = `${LINK}
scalar DateTime
type Transaction @shareable { chain: String! }
input PaginationInput { page: Int! limit: Int! }
enum LangType { ru }
type Query { getAccount: String }
`;

const subjects = (appSdl: string, packageId = '@voskhod/ku') =>
  checkAppSubgraph({ coreSdl: CORE, appSdl: `${LINK}\n${appSdl}`, packageId }).map((v) => v.subject);

describe('приставка схемы по имени пакета', () => {
  it('happy: ключ — имя после области строчными без разделителей', () => {
    expect(appSchemaPrefix('@voskhod/ku')).toEqual({ key: 'ku', typePrefix: 'Ku', fieldPrefix: 'ku' });
    expect(appSchemaPrefix('@voskhod/Chat-Coop')).toEqual({ key: 'chatcoop', typePrefix: 'Chatcoop', fieldPrefix: 'chatcoop' });
  });

  it('break: имя не начинается с латинской буквы — приставки нет, приложение отклоняется', () => {
    expect(appSchemaPrefix('@voskhod/1c')).toBeNull();
    expect(subjects('type Query { x: Int }', '@voskhod/1c')).toEqual(['@voskhod/1c']);
  });

  it('happy: собственные типы и поля запросов с приставкой, общие типы в форме ядра — нарушений нет', () => {
    expect(
      subjects(`
        scalar DateTime
        type Transaction @shareable { chain: String! }
        input PaginationInput { page: Int! limit: Int! }
        type KuDecision { id: ID! at: DateTime tx: Transaction }
        enum KuStatus { draft }
        type Query { kuDecisions(options: PaginationInput): [KuDecision!]! _service: String }
        type Mutation { kuSign: Transaction }
      `),
    ).toEqual([]);
  });

  it('break: тип без приставки и поле запроса без приставки', () => {
    expect(subjects('type Decision { id: ID! } type Query { decisions: [Decision] }')).toEqual([
      'Decision',
      'Query.decisions',
    ]);
  });

  it('side: приставка внутри имени — подсказка переносит её в начало, не повторяя', () => {
    const v = checkAppSubgraph({ coreSdl: CORE, appSdl: `${LINK}\ninput CreateKuDecisionInput { id: ID }`, packageId: '@voskhod/ku' });
    expect(v[0].reason).toMatch(/назовите его KuCreateDecisionInput$/);
  });

  it('break: приставка без границы — KubFoo не принадлежит приложению ku, kuber не поле ku', () => {
    expect(subjects('type KubFoo { id: ID } type Query { kuber: Int }')).toEqual(['KubFoo', 'Query.kuber']);
  });

  it('happy: ku и kub не пересекаются — тип KubFoo законен для kub', () => {
    expect(subjects('type KubFoo { id: ID } type Query { kubFoo: KubFoo }', '@voskhod/kub')).toEqual([]);
  });

  it('break: копия типа ядра, не входящего в общие, — отказ с подсказкой', () => {
    const v = checkAppSubgraph({ coreSdl: `${CORE}\ntype Account { id: ID }`, appSdl: `${LINK}\ntype Account { id: ID }`, packageId: '@voskhod/ku' });
    expect(v).toHaveLength(1);
    expect(v[0].reason).toMatch(/совпадает с типом ядра/);
  });

  it('break: приложение добавляет поле к общему типу', () => {
    expect(subjects('type Transaction @shareable { chain: String! extra: Int }')).toEqual(['Transaction.extra']);
  });

  it('break: тип поля общего типа расходится с ядром', () => {
    expect(subjects('type Transaction @shareable { chain: Int }')).toEqual(['Transaction.chain']);
  });

  it('break: во входном общем типе нет поля ядра — федерация срезала бы вход ядра', () => {
    expect(subjects('input PaginationInput { page: Int! }')).toEqual(['PaginationInput.limit']);
  });

  it('side: объектный общий тип с частью полей ядра (старый SDK) — допустим', () => {
    const v = checkAppSubgraph({
      coreSdl: CORE.replace('type Transaction @shareable { chain: String! }', 'type Transaction @shareable { chain: String! hash: String }'),
      appSdl: `${LINK}\ntype Transaction @shareable { chain: String! }`,
      packageId: '@voskhod/ku',
    });
    expect(v).toEqual([]);
  });

  it('break: перечисление общего типа расходится с ядром', () => {
    expect(subjects('enum LangType { ru en }')).toEqual(['LangType']);
  });

  it('side: список общих типов содержит документ, подпись, транзакцию и пагинацию', () => {
    expect(SHARED_SCHEMA_TYPES).toEqual(
      expect.arrayContaining(['DocumentAggregate', 'SignatureInfo', 'Transaction', 'PaginationInput', 'AccountType']),
    );
  });
});

describe('сборщик схемы узла применяет правило', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const serve = (byUrl: Record<string, string>) => {
    global.fetch = jest.fn(async (url: string | URL | Request) => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { _service: { sdl: byUrl[String(url)] } } }),
    })) as unknown as typeof fetch;
  };

  const core = { name: 'core-coopback', url: 'http://core/graphql', packageId: 'core@coopback' };
  const ku = { name: 'voskhod-ku', url: 'http://ku/graphql', packageId: '@voskhod/ku' };

  it('break: приложение с типом без приставки — отказ SubgraphRuleError с причиной, даже если схема свелась бы', async () => {
    serve({ [core.url]: CORE, [ku.url]: `${LINK}\ntype Decision { id: ID } type Query { kuDecisions: [Decision] }` });
    const composer = new IntrospectionSupergraphComposer();
    const err = await composer.compose([core, ku]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SubgraphRuleError);
    expect((err as Error).message).toMatch(/Decision — тип без приставки приложения: назовите его KuDecision/);
  });

  it('happy: приложение по правилу сводится с ядром', async () => {
    serve({ [core.url]: CORE, [ku.url]: `${LINK}\ntype KuDecision { id: ID } type Query { kuDecisions: [KuDecision] }` });
    const sdl = await new IntrospectionSupergraphComposer().compose([core, ku]);
    expect(sdl).toContain('type KuDecision');
  });

  it('side: ядро правилу не подлежит — собственные имена ядра без приставки', async () => {
    serve({ [core.url]: CORE });
    await expect(new IntrospectionSupergraphComposer().compose([core])).resolves.toContain('getAccount');
  });
});
