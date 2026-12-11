// Сценарий: Стол ПВЗ — «ПВЗ кооператива».
// Список всех пунктов выдачи. Видно председателю КУ (operator/branch-chairman).
// Маршрут /<coopname>/market-admin/issuance-points (workspace market-pvz).

import { cleanViteOverlays, dismissOnboardingDialogs, env, loginAsChairman } from '../../../lib/harness.mjs';
import { openMarketPage } from '../../../lib/marketplace-frame.mjs';

export const meta = {
  title: 'Стол председателя ПВЗ — список ПВЗ кооператива',
  assetsDir: 'assets/new/marketplace/chairman/branches',
  role: 'chairman',
};

export default async ({ page, shot }) => {
  await page.addInitScript(() => localStorage.setItem('harness:noBranchOverlay', '1'));
  await loginAsChairman(page);
  await dismissOnboardingDialogs(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/issuance-points`,
    null,
    { timeout: 90000 },
  );
  await dismissOnboardingDialogs(page);
  // Дождаться, пока Yandex JS API инициализирует карту в контейнере
  // (ymaps вставляет свой DOM/canvas внутрь .ku-map-with-list__map), затем
  // дать тайлам прогрузиться. Без этого кадр ловит пустой белый контейнер.
  await frame
    .locator('.ku-map-with-list__map > *')
    .first()
    .waitFor({ state: 'attached', timeout: 20000 })
    .catch(() => {});
  await page.waitForTimeout(6000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-pvz-list',
    `Список ПВЗ кооператива с картой Яндекса: на карте — плейсмарки кооперативных участков, справа/снизу — список ПВЗ с адресом и статусом. URL: \`${page.url()}\`.`,
  );
};
