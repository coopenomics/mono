#!/usr/bin/env node
// Гейт целостности подписанных документов.
//
// Зачем. Контракт проверяет подпись по `hash`, а поля документа читает из
// `meta`. Если не сверить `sha256(meta) == meta_hash` и
// `hash == sha256(meta_hash || doc_hash)`, в `meta` можно подменить сумму
// заявления или имя, не ломая подпись. Поэтому:
//  1) общая `verify_document_or_fail` обязана держать обе проверки;
//  2) любой контракт, читающий поля `document.meta` через DocumentMeta,
//     обязан вызвать `verify_document_or_fail` (иначе метаданные не доверенные);
//  3) клиентский/серверный код не должен собирать `meta` в цепь голым
//     JSON.stringify — для этого есть `serializeDocumentMeta` / `Document.finalize`,
//     которые совпадают с preimage подписанного meta_hash.
//
// Запуск: node scripts/check-document-integrity.mjs   (входит в `pnpm check`)

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS = join(REPO_ROOT, 'components/contracts/cpp');
const DOCUMENT_CORE = join(CONTRACTS, 'lib/domain/document_core.hpp');

const TS_ROOTS = [
  'components/controller/src',
  'components/extension-kit/src',
  'components/extension-sdk/src',
  'components/signing/src',
  'components/desktop/src',
  'components/boot/src',
  'components/api-tests/src',
];

// Где JSON.stringify(meta) — не сборка документа в цепь:
// - legacy-ветка сверки старого документа с оригиналом в базе;
// - meta подписи (не входит в meta_hash документа);
// - диагностический вывод payload в скрипте стенда.
const SERIALIZE_ALLOWLIST = new Set([
  'components/controller/src/domain/document/services/document-validation.service.ts',
  'components/signing/src/document.ts',
  'components/boot/src/scripts/diag-sign-apl.ts',
]);

const errors = [];

function fail(message) {
  errors.push(message);
}

function read(rel) {
  return readFileSync(join(REPO_ROOT, rel), 'utf8');
}

const core = readFileSync(DOCUMENT_CORE, 'utf8');
for (const marker of ['meta_matches_hash', 'hash_matches_chain', 'DOCUMENT_META_HASH_MISMATCH', 'DOCUMENT_HASH_CHAIN_MISMATCH']) {
  if (!core.includes(marker)) {
    fail(`components/contracts/cpp/lib/domain/document_core.hpp: verify_document_or_fail потерял проверку целостности (${marker})`);
  }
}

function walk(dir, extensions) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, extensions));
    else if (extensions.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

for (const file of walk(CONTRACTS, ['.cpp'])) {
  const source = readFileSync(file, 'utf8');
  if (source.includes('DocumentMeta::') && !source.includes('verify_document_or_fail(')) {
    fail(`${relative(REPO_ROOT, file)}: читает документ.meta без verify_document_or_fail`);
  }
}

const manualMetaStringify = /JSON\.stringify\([^;\n]*\.meta\b/;
for (const rootRel of TS_ROOTS) {
  for (const file of walk(join(REPO_ROOT, rootRel), ['.ts', '.vue'])) {
    if (/\.(spec|test)\.ts$/.test(file)) continue;
    const rel = relative(REPO_ROOT, file);
    if (SERIALIZE_ALLOWLIST.has(rel)) continue;
    const source = readFileSync(file, 'utf8');
    const lines = source.split('\n');
    lines.forEach((line, index) => {
      if (manualMetaStringify.test(line)) {
        fail(`${rel}:${index + 1}: meta документа сериализуется голым JSON.stringify — используйте serializeDocumentMeta/Document.finalize`);
      }
    });
  }
}

if (errors.length > 0) {
  console.error('Гейт целостности подписанных документов:');
  for (const error of errors) console.error(`  ✗ ${error}`);
  process.exit(1);
}
console.log('  ок: проверки целостности подписанных документов на месте');
