// Сценарий: operator-стол «Склад моего КУ» (Story 9.1).
// Таблица marketplace_inventory отфильтрована по braname; per-row статусы
// (LABELED / ISSUED / RETURNED / WRITTEN_OFF), фильтры по статусу/orderer,
// summary count by status. Backend: Warehouse: ['read:own-KU'].

import { cleanViteOverlays, dismissOnboardingDialogs, env, loginAs, signOnboardingAgreements } from '../../../lib/harness.mjs';
import { openMarketPage } from '../../../lib/marketplace-frame.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'),
  );

export const meta = {
  mode: 'docs',
  feature: 'marketplace.supply',
  cases: ['mkt.supply.happy.04'],
  prepare: [
    'marketplace:01-l1-accept',
    'marketplace:02-branches',
    'marketplace:03-assign-branches',
    'marketplace:04-supplier',
    'marketplace:05-sign-offer',
    'marketplace-deposits:fund',
  ],
  title: 'Стол ПВЗ — склад моего кооперативного участка',
  docPath: 'new/marketplace/operator/warehouse.md',
  assetsDir: 'assets/new/marketplace/operator/warehouse',
  role: 'user',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
};

export default async ({ page, shot }) => {
  // Склад scoped `read:own-KU` — логинимся председателем Красногорск (chairkrg),
  // владельцем КУ `krg`, иначе таблица наклеек пуста.
  const fixture = loadFixture('chairkrg');
  await page.addInitScript(() => localStorage.setItem('harness:noBranchOverlay', '1'));
  await loginAs(page, fixture);
  // chairkrg при первом входе подписывает онбординг-соглашения (on-chain),
  // иначе их takeover-диалог перекрывает страницу склада.
  await signOnboardingAgreements(page);
  await dismissOnboardingDialogs(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/warehouse`,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(2000);
  await signOnboardingAgreements(page);
  await dismissOnboardingDialogs(page);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-operator-warehouse',
    `«Склад моего КУ» председателя КУ: фильтры (код КУ, состояние наклейки, заказчик) и пустая таблица до запроса. URL: \`${page.url()}\`.`,
  );

  // Ввести код КУ и обновить — показать промаркированные наклейки магистрали II
  const kuInput = frame.locator('.q-field', { hasText: /код кооперативного участка/i }).locator('input').first();
  if (await kuInput.isVisible().catch(() => false)) {
    await kuInput.fill('krg');
    await page.waitForTimeout(400);
    const refreshBtn = frame.locator('.q-btn', { hasText: /обновить/i }).first();
    if (await refreshBtn.isVisible().catch(() => false)) await refreshBtn.click();
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await cleanViteOverlays(page);
    await shot(
      page,
      '02-warehouse-loaded',
      `Склад КУ «krg» после запроса: таблица наклеек с штрих-кодом, имуществом, заказчиком, единицами, состоянием и датой маркировки.`,
    );
  }
};
