// Выбор наборов blackbox по изменённым файлам (C28-111). Идёт в задаче plan
// workflow blackbox.yaml: node --test scripts/blackbox/select-suites.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectSuites } from './select-suites.mjs';

const registry = {
  marketplace: ['components/desktop/src/pages/Marketplace/**'],
  edubridge: [],
  capital: [],
};

test('правка ядра — только ядро', () => {
  const { suites } = selectSuites(['components/controller/src/application/soviet/soviet.service.ts'], registry);
  assert.deepEqual(suites, ['core']);
});

test('ядро есть всегда, даже без изменений', () => {
  assert.deepEqual(selectSuites([], registry).suites, ['core']);
});

test('контракт Стола заказов — ядро и marketplace', () => {
  const { suites, why } = selectSuites(['components/contracts/cpp/marketplace/src/p.mkt.supply/refusepart.cpp'], registry);
  assert.deepEqual(suites, ['core', 'marketplace']);
  assert.match(why.marketplace, /refusepart/);
});

test('маска реестра тестов относит файл к набору своей фичи', () => {
  const { suites } = selectSuites(['components/desktop/src/pages/Marketplace/OperatorReception/index.vue'], registry);
  assert.deepEqual(suites, ['core', 'marketplace']);
});

test('Образование и Благорост — свои наборы', () => {
  const { suites } = selectSuites([
    'components/controller/src/extensions/edubridge/application/workers/edubridge-hold.worker.ts',
    'components/api-tests/src/capital/projects.test.ts',
  ], registry);
  assert.deepEqual(suites, ['core', 'edubridge', 'capital']);
});

test('каркас приложений и стенд задевают все наборы', () => {
  for (const file of ['components/extension-kit/src/config/stand-time.ts', 'scripts/blackbox/stack.sh', '.github/workflows/blackbox.yaml']) {
    assert.deepEqual(selectSuites([file], registry).suites, ['core', 'marketplace', 'edubridge', 'capital'], file);
  }
});
