// Сценарий: admin-стол «Экосистема» (Story 9.4).
// Read-only реестр controller'ов других кооперативов с расширением Стола
// заказов. MVP — заглушка до подключения platform ecosystem_registry.

import { cleanViteOverlays, env, loginAsChairman } from '../../../lib/harness.mjs';
import { openMarketPage } from '../../../lib/marketplace-frame.mjs';

export const meta = {
  title: 'Стол председателя — реестр экосистемы',
  docPath: 'new/marketplace/chairman/ecosystem.md',
  assetsDir: 'assets/new/marketplace/chairman/ecosystem',
  role: 'chairman',
};

export default async ({ page, shot }) => {
  await loginAsChairman(page);
  await page.evaluate(() => localStorage.setItem('harness:noBranchOverlay', '1'));

  await openMarketPage(page, `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/ecosystem`, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-ecosystem',
    `Реестр экосистемы кооперативов с расширением Стола заказов. URL: \`${page.url()}\`.`,
  );
};
