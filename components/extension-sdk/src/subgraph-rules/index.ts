/**
 * Правило схемы приложения каталога: собственные имена — с приставкой
 * приложения, общие имена — только общие типы платформы и в форме ядра.
 *
 * Оркестратор узла сводит подграф ядра и подграфы приложений в одну схему.
 * Два подграфа с одноимённым типом или одноимённым полем запроса либо не
 * сводятся вовсе, либо сводятся с потерей полей: входной тип федерация
 * сводит пересечением полей. Без правила приложение одного издателя
 * исключает из схемы приложение другого издателя или урезает вход ядра
 * (03.12.2026, «Кооперативный участок» 0.1.0 скопировал документные типы ядра).
 *
 * Правило проверяется дважды одним кодом: набор издателя (`app-kit`)
 * останавливает выпуск, оркестратор узла отказывает приложению в подключении
 * к схеме. Проверка только на стороне издателя не защищает узел: выпуск можно
 * собрать и без набора.
 *
 * Приставка выводится из имени пакета. Ключ — имя после области, только
 * строчные латинские буквы и цифры (`@voskhod/chat-coop` → `chatcoop`).
 * Типы приложения начинаются с ключа с заглавной первой буквой и следующей
 * заглавной буквой (`ChatcoopRoom`), поля `Query`/`Mutation`/`Subscription` —
 * с ключа и следующей заглавной буквы (`chatcoopRooms`). Внутри приставки
 * заглавных букв нет, поэтому приставки разных ключей не пересекаются:
 * `KubFoo` не подходит приложению `ku` — после `Ku` стоит строчная `b`.
 * Каталог закрепляет ключ за первым опубликованным пакетом.
 *
 * Модуль зависит только от `graphql`.
 */
import {
  Kind,
  parse,
  print,
  type DefinitionNode,
  type DocumentNode,
  type FieldDefinitionNode,
  type InputValueDefinitionNode,
} from 'graphql';

/**
 * Общие типы платформы — объявлены в `@coopenomics/extension-sdk/graphql`.
 * Приложение берёт их из SDK без копий; гейт `pnpm check`
 * (`scripts/check-shared-graphql-types.mjs`) держит список равным объявлениям.
 */
export const SHARED_SCHEMA_TYPES: readonly string[] = [
  'AccountType',
  'DocumentAggregate',
  'EntrepreneurCertificate',
  'GenerateDocumentInput',
  'GenerateDocumentOptionsInput',
  'GenerateMetaDocumentInput',
  'GeneratedDocument',
  'IndividualCertificate',
  'LangType',
  'MetaDocumentInput',
  'OrganizationCertificate',
  'PaginationInput',
  'RepresentedByCertificate',
  'SignatureInfo',
  'SignatureInfoInput',
  'SignedDigitalDocument',
  'SignedDigitalDocumentInput',
  'Transaction',
  'UserCertificateUnion',
];

/** Встроенные и служебные имена схемы: их объявляет GraphQL или федерация. */
const RESERVED_TYPES = new Set([
  'Query',
  'Mutation',
  'Subscription',
  'String',
  'Int',
  'Float',
  'Boolean',
  'ID',
  '_Any',
  '_Entity',
  '_Service',
  'link__Import',
  'link__Purpose',
  'federation__FieldSet',
  'federation__Scope',
  'federation__Policy',
  'FieldSet',
]);

const ROOT_TYPES = new Set(['Query', 'Mutation', 'Subscription']);
const FEDERATION_FIELDS = new Set(['_service', '_entities']);

export interface AppSchemaPrefix {
  /** Ключ приставки, уникальный в каталоге: `chatcoop`. */
  key: string;
  /** Приставка типов: `Chatcoop`. */
  typePrefix: string;
  /** Приставка полей запросов: `chatcoop`. */
  fieldPrefix: string;
}

/**
 * Приставка схемы по имени пакета (`@scope/name`). `null` — из имени ключ не
 * выводится (нет латинских букв в начале).
 */
export function appSchemaPrefix(packageId: string): AppSchemaPrefix | null {
  const name = packageId.includes('/') ? packageId.slice(packageId.indexOf('/') + 1) : packageId;
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!/^[a-z]/.test(key)) return null;
  return { key, typePrefix: key[0].toUpperCase() + key.slice(1), fieldPrefix: key };
}

/** Имя начинается с приставки, за ней — заглавная латинская буква. */
function hasPrefix(name: string, prefix: string): boolean {
  return name.length > prefix.length && name.startsWith(prefix) && /[A-Z]/.test(name[prefix.length]);
}

export interface SubgraphViolation {
  /** Имя типа или `Тип.поле`. */
  subject: string;
  /** Причина — текстом для издателя и для страницы приложения. */
  reason: string;
}

type Named = DefinitionNode & { name: { value: string } };

function definitionsByName(doc: DocumentNode): Map<string, Named[]> {
  const out = new Map<string, Named[]>();
  for (const d of doc.definitions) {
    if (!('name' in d) || !d.name) continue;
    if (d.kind === Kind.DIRECTIVE_DEFINITION) continue;
    const named = d as Named;
    const list = out.get(named.name.value) ?? [];
    list.push(named);
    out.set(named.name.value, list);
  }
  return out;
}

function fieldsOf(defs: Named[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of defs) {
    const fields = (d as { fields?: ReadonlyArray<FieldDefinitionNode | InputValueDefinitionNode> }).fields ?? [];
    for (const f of fields) out.set(f.name.value, print(f.type));
  }
  return out;
}

function valuesOf(defs: Named[]): Set<string> {
  const out = new Set<string>();
  for (const d of defs) {
    for (const v of (d as { values?: ReadonlyArray<{ name: { value: string } }> }).values ?? []) out.add(v.name.value);
    for (const t of (d as { types?: ReadonlyArray<{ name: { value: string } }> }).types ?? []) out.add(t.name.value);
  }
  return out;
}

const kindOf = (defs: Named[]): string => defs[0].kind.replace(/_(TYPE_)?(DEFINITION|EXTENSION)$/, '');

/**
 * Нарушения правила в схеме приложения. Пустой список — приложение можно
 * сводить с ядром. Конфликты, которых правило не видит (тип с приставкой,
 * совпавший с типом ядра), находит само сведение.
 */
export function checkAppSubgraph(input: { coreSdl: string; appSdl: string; packageId: string }): SubgraphViolation[] {
  const prefix = appSchemaPrefix(input.packageId);
  if (!prefix) {
    return [{ subject: input.packageId, reason: 'из имени пакета не выводится приставка схемы: имя начинается не с латинской буквы' }];
  }
  const core = definitionsByName(parse(input.coreSdl));
  const app = definitionsByName(parse(input.appSdl));
  const shared = new Set(SHARED_SCHEMA_TYPES);
  const out: SubgraphViolation[] = [];

  for (const [name, defs] of app) {
    if (ROOT_TYPES.has(name)) {
      for (const field of fieldsOf(defs).keys()) {
        if (FEDERATION_FIELDS.has(field) || hasPrefix(field, prefix.fieldPrefix)) continue;
        out.push({
          subject: `${name}.${field}`,
          reason: `поле запроса без приставки приложения: назовите его ${prefix.fieldPrefix}${field[0].toUpperCase()}${field.slice(1)}`,
        });
      }
      continue;
    }
    if (RESERVED_TYPES.has(name)) continue;
    const coreDefs = core.get(name);
    // Скаляр, объявленный ядром (DateTime, JSON), сводится без конфликта.
    if (defs[0].kind === Kind.SCALAR_TYPE_DEFINITION && coreDefs?.[0].kind === Kind.SCALAR_TYPE_DEFINITION) continue;

    if (shared.has(name)) {
      if (!coreDefs) continue; // ядро без этого типа — сведение покажет расхождение
      out.push(...compareShared(name, defs, coreDefs));
      continue;
    }
    if (hasPrefix(name, prefix.typePrefix)) continue;
    // Приставка внутри имени (`CreateKuDecisionInput`) переносится в начало, а не повторяется.
    const suggested = prefix.typePrefix + name.replace(new RegExp(`${prefix.typePrefix}(?=[A-Z])`), '');
    out.push({
      subject: name,
      reason: coreDefs
        ? `тип совпадает с типом ядра и не входит в общие типы платформы: возьмите общий тип из @coopenomics/extension-sdk/graphql или назовите свой ${suggested}`
        : `тип без приставки приложения: назовите его ${suggested}`,
    });
  }
  return out;
}

/** Общий тип в приложении обязан совпадать с ядром: иначе он меняет форму типа ядра. */
function compareShared(name: string, app: Named[], core: Named[]): SubgraphViolation[] {
  if (kindOf(app) !== kindOf(core)) {
    return [{ subject: name, reason: `общий тип объявлен другим видом, чем в ядре` }];
  }
  const kind = app[0].kind;
  if (kind === Kind.ENUM_TYPE_DEFINITION || kind === Kind.UNION_TYPE_DEFINITION) {
    const a = valuesOf(app);
    const c = valuesOf(core);
    const same = a.size === c.size && [...a].every((v) => c.has(v));
    return same ? [] : [{ subject: name, reason: `состав общего типа расходится с ядром: обновите @coopenomics/extension-sdk` }];
  }
  const a = fieldsOf(app);
  const c = fieldsOf(core);
  const out: SubgraphViolation[] = [];
  for (const [field, type] of a) {
    if (!c.has(field)) out.push({ subject: `${name}.${field}`, reason: 'поля нет в общем типе ядра: приложение не добавляет поля к общим типам' });
    else if (c.get(field) !== type) out.push({ subject: `${name}.${field}`, reason: `тип поля ${type}, у ядра ${c.get(field)}: обновите @coopenomics/extension-sdk` });
  }
  // Вход федерация сводит пересечением полей: недостающее поле срезало бы вход ядра.
  if (kind === Kind.INPUT_OBJECT_TYPE_DEFINITION) {
    for (const field of c.keys()) {
      if (!a.has(field)) out.push({ subject: `${name}.${field}`, reason: 'во входном общем типе нет поля ядра: обновите @coopenomics/extension-sdk' });
    }
  }
  return out;
}
