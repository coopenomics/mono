#!/usr/bin/env node
/**
 * Сведение схемы приложения со схемой ядра — до выпуска.
 *
 *   node check-subgraph.mjs <подграф ядра> <подграф приложения> <имя пакета>
 *
 * Оркестратор узла сводит подграфы ядра и приложений в одну схему
 * библиотекой федерации Apollo (`composeServices`). Приложение, чья схема с
 * ядром не сводится, оркестратор исключает, и каждый запрос его рамки
 * получает ошибку (03.12.2026, «Кооперативный участок» 0.1.0). Здесь — та же
 * библиотека и та же версия, поэтому отказ виден издателю в терминале.
 *
 * Сначала — правило схемы платформы (`@coopenomics/extension-sdk/subgraph-rules`):
 * собственные типы и поля запросов с приставкой по имени пакета, общие типы
 * в форме ядра. Тем же правилом оркестратор узла отказывает приложению в
 * подключении к схеме. Затем отказом считаются ошибки сведения и подсказки
 * `INCONSISTENT_*` (кроме
 * расхождения описаний): каждая значит, что приложение меняет форму типа
 * ядра — входной тип федерация сводит пересечением полей и срезала бы поля у
 * входа ядра.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'graphql';
import { composeServices } from '@apollo/composition';
import { checkAppSubgraph } from '@coopenomics/extension-sdk/subgraph-rules';

const [corePath, appPath, appName = 'app'] = process.argv.slice(2);
if (!corePath || !appPath) {
  console.error('использование: check-subgraph.mjs <подграф ядра> <подграф приложения> <имя пакета>');
  process.exit(2);
}

const coreSdl = readFileSync(corePath, 'utf8');
const appSdl = readFileSync(appPath, 'utf8');
const ruleProblems = checkAppSubgraph({ coreSdl, appSdl, packageId: appName }).map((v) => `${v.subject} — ${v.reason}`);

const subgraphName = appName.replace(/^@/, '').replace(/[^A-Za-z0-9_-]/g, '-');
const result = composeServices([
  { name: 'core-coopback', url: 'http://core', typeDefs: parse(coreSdl) },
  { name: subgraphName, url: 'http://app', typeDefs: parse(appSdl) },
]);

const problems = [...ruleProblems, ...(result.errors ?? []).map((e) => e.message)];
for (const hint of result.hints ?? []) {
  const code = hint.definition?.code ?? '';
  if (code.startsWith('INCONSISTENT_') && code !== 'INCONSISTENT_DESCRIPTION') problems.push(`${code}: ${hint.message}`);
}

if (problems.length > 0) {
  console.error(`схема ${appName} не сводится со схемой ядра (${problems.length}):`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error(
    [
      '',
      'Общие типы платформы (документ, подпись, сертификаты, транзакция, пагинация,',
      'AccountType, LangType) берите из @coopenomics/extension-sdk/graphql — не копируйте их.',
      'Свои типы и поля запросов называйте с приставкой по имени пакета: @voskhod/ku —',
      'типы KuDecision, KuPaginatedDecisions, поля kuDecisions, kuSignDecision.',
      'Приложение с нарушением оркестратор узла к схеме не подключит.',
    ].join('\n'),
  );
  process.exit(1);
}
console.log(`схема ${appName} сводится со схемой ядра`);
