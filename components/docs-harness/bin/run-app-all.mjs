#!/usr/bin/env node
/**
 * Сюита документации приложения каталога, чьи сценарии лежат в его
 * репозитории (папка docs-harness/, решение владельца 03.12.2026).
 *
 * Перед сюитой scripts/blackbox/stack.sh ui копирует из клона приложения:
 *   docs-harness/scenarios/*.mjs → scenarios/<приложение>/
 *   docs-harness/suite.json      → scenarios/<приложение>/suite.json
 *   docs-harness/seed/index.ts   → components/api-tests/src/seed/<приложение>/
 * Пути импорта после копирования те же, что у сценариев ядра
 * (`../../lib/harness.mjs`, `../../core/...`).
 *
 * suite.json: { "groups": [ { "name": "…", "scenarios": ["chat", …] } ] }
 *
 *   node bin/run-app-all.mjs <приложение> [--only=… --from=…]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSuite } from '../lib/suite.mjs';

const [app, ...args] = process.argv.slice(2);
if (!app) {
  console.error('приложение: node bin/run-app-all.mjs <приложение>');
  process.exit(2);
}
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scenarios', app, 'suite.json');
if (!fs.existsSync(file)) {
  console.error(`✗ нет ${path.relative(process.cwd(), file)} — сценарии приложения не скопированы`);
  process.exit(2);
}
const { groups } = JSON.parse(fs.readFileSync(file, 'utf8'));

process.exit(await runSuite({ app, groups, args }));
