#!/usr/bin/env node
/**
 * Собирает общую клиентскую GraphQL-схему документации:
 *   core schema (`components/controller/schema.gql`, генерируется из кода)
 * + схемы всех приложений из `components/docs/app-schemas/manifest.json`.
 *
 * Результат:
 *   - combined SDL для SpectaQL (`components/controller/schema.combined.gql`);
 *   - SDL и introspection JSON для фолбека GraphiQL-песочницы
 *     (`components/docs/docs/graphql/schema.graphql` и `introspection.json`).
 *
 * Это fallback и справочник; песочница на живом endpoint всегда получает
 * схему через introspection, потому что набор приложений у кооператива свой.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../controller/package.json', import.meta.url));
const { parse, print, printSchema, buildSchema, introspectionFromSchema, Kind } = require('graphql');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const corePath = resolve(root, arg('--core', 'components/controller/schema.gql'));
const manifestPath = resolve(root, arg('--manifest', 'components/docs/app-schemas/manifest.json'));
const schemasDir = dirname(manifestPath);
const outSdl = resolve(root, arg('--out-sdl', 'components/controller/schema.combined.gql'));
const outGraphqlSdl = resolve(root, arg('--out-graphql-sdl', 'components/docs/docs/graphql/schema.graphql'));
const outIntrospection = resolve(root, arg('--out-introspection', 'components/docs/docs/graphql/introspection.json'));

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const sources = [{ id: 'core', path: corePath }];
for (const app of manifest.apps ?? []) {
  if (!app.schema) continue;
  sources.push({ id: app.id, path: resolve(schemasDir, app.schema) });
}

const merged = new Map();
const warnings = [];
function defKey(def) {
  if (!def.name) return null;
  return `${def.kind}:${def.name.value}`;
}
function typeKeyOf(field) {
  return print(field.type);
}
function mergeList(existing, incoming, nameOf, mergeFn) {
  const byName = new Map((existing ?? []).map((v) => [nameOf(v), v]));
  for (const item of incoming ?? []) {
    const key = nameOf(item);
    if (!byName.has(key)) byName.set(key, item);
    else if (mergeFn) mergeFn(byName.get(key), item);
  }
  return [...byName.values()];
}
const fieldMergeChecks = [];
function mergeFields(existing, incoming, owner, fieldNameOf = (f) => f.name.value) {
  const byName = new Map((existing ?? []).map((f) => [fieldNameOf(f), f]));
  for (const field of incoming ?? []) {
    const key = fieldNameOf(field);
    if (!byName.has(key)) {
      byName.set(key, field);
    } else if (field.type && typeKeyOf(byName.get(key)) !== typeKeyOf(field)) {
      fieldMergeChecks.push(`${owner}.${key}: ${typeKeyOf(byName.get(key))} vs ${typeKeyOf(field)}`);
    }
  }
  return [...byName.values()];
}

for (const src of sources) {
  let doc;
  try {
    doc = parse(readFileSync(src.path, 'utf8'));
  } catch (e) {
    throw new Error(`не удалось прочитать схему ${src.id} (${src.path}): ${e.message}`);
  }
  for (const def of doc.definitions) {
    if (def.kind === Kind.SCHEMA_DEFINITION) continue;
    if (!def.name) continue;
    const key = defKey(def);
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, def);
      continue;
    }
    if (
      def.kind === Kind.OBJECT_TYPE_DEFINITION ||
      def.kind === Kind.INPUT_OBJECT_TYPE_DEFINITION ||
      def.kind === Kind.INTERFACE_TYPE_DEFINITION
    ) {
      prev.fields = mergeFields(
        prev.fields,
        def.fields,
        `${src.id}:${def.name.value}`,
        def.kind === Kind.INPUT_OBJECT_TYPE_DEFINITION
          ? (f) => f.name.value
          : (f) => f.name.value,
      );
      // input field type check
      if (def.kind === Kind.INPUT_OBJECT_TYPE_DEFINITION) {
        const map = new Map((def.fields ?? []).map((f) => [f.name.value, f]));
        for (const f of prev.fields ?? []) {
          const other = map.get(f.name.value);
          if (other && print(f.type) !== print(other.type)) {
            fieldMergeChecks.push(`${def.name.value}.${f.name.value}: ${print(f.type)} vs ${print(other.type)}`);
          }
        }
      }
    } else if (def.kind === Kind.ENUM_TYPE_DEFINITION) {
      prev.values = mergeList(prev.values, def.values, (v) => v.name.value);
    } else if (def.kind === Kind.UNION_TYPE_DEFINITION) {
      prev.types = mergeList(prev.types, def.types, (t) => t.name.value);
    } else if (def.kind === Kind.DIRECTIVE_DEFINITION) {
      // первый (из ядра) считается каноническим
    } else if (def.kind === Kind.SCALAR_TYPE_DEFINITION) {
      // первый (из ядра/первого приложения) канонический
    }
  }
}

if (fieldMergeChecks.length > 0) {
  warnings.push(
    `расхождения типов одинаковых полей у ${fieldMergeChecks.length} пол.(ей), оставлен вариант из первой схемы: ` +
      fieldMergeChecks.slice(0, 12).join('; '),
  );
}

const documentNode = { kind: Kind.DOCUMENT, definitions: [...merged.values()] };
const rawSdl = print(documentNode);
let schema;
try {
  schema = buildSchema(rawSdl);
} catch (e) {
  throw new Error(`объединённая схема не валидна: ${e.message}`);
}
const schemaSdl = printSchema(schema);
const introspection = introspectionFromSchema(schema, { descriptions: true, specifiedByUrl: true, inputValueDeprecation: true });

for (const [path, content] of [
  [outSdl, schemaSdl],
  [outGraphqlSdl, schemaSdl],
  [outIntrospection, JSON.stringify(introspection)],
]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

const rootQuery = schema.getQueryType()?.getFields() ?? {};
const rootMutation = schema.getMutationType()?.getFields() ?? {};
console.log(
  `Объединённая схема: источников ${sources.length} (${sources.map((s) => s.id).join(', ')}), ` +
    `Query ${Object.keys(rootQuery).length}, Mutation ${Object.keys(rootMutation).length}; ` +
    `SDL ${outSdl}, introspection ${outIntrospection}`,
);
for (const w of warnings) console.warn(`WARN: ${w}`);
