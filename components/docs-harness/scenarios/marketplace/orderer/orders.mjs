// Сценарий: orderer-стол «Мои заказы» (/:coopname/market/my-orders).
// Снимает раздел «Мои заказы» пайщицы Екатерины (Story 4.6): список её заказов
// строками с датой оформления, количеством, суммой, пунктом выдачи и
// состоянием, а также фильтр по состоянию (Все / Активные / Получены /
// Отменены). Цель — задокументировать orderer-таблицу
// на стенде с реальными заказами магистрали II.
//
// Фикстура: ekaterina (создана сценарием extension-gate; в её state уже
// подписаны общие соглашения, повторного онбординга на стенде не будет).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs } from '../../../lib/harness.mjs';
import { openMarketPage, signDesktopAgreements } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'),
  );

export const meta = {
  title: 'Стол заказчика — «Мои заказы»',
  docPath: 'new/marketplace/orderer/my-orders.md',
  assetsDir: 'assets/new/marketplace/orderer/my-orders',
  role: 'user',
  fixture: 'ekaterina',
  fixtures: ['ekaterina'],
};

// Пройти онбординг общих соглашений (4 диалога ЦПП Кошелька + базовые)
async function signAllAgreements(page) {
  let dialogsSigned = 0;
  for (let i = 0; i < 8; i++) {
    const clicked = await page.evaluate(() => {
      const portals = Array.from(document.querySelectorAll('[id^="q-portal--dialog--"]'))
        .filter((p) => getComputedStyle(p).display !== 'none');
      if (portals.length === 0) return false;
      const top = portals[portals.length - 1];
      const btn = Array.from(top.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Подписать' && !b.disabled);
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center', behavior: 'instant' });
      btn.click();
      return true;
    });
    if (!clicked) break;
    dialogsSigned += 1;
    await page.waitForTimeout(3500);
  }
  return dialogsSigned;
}

export default async ({ page, shot }) => {
  const fixture = loadFixture('ekaterina');

  await loginAs(page, fixture);
  await page.evaluate(() => localStorage.setItem('harness:noBranchOverlay', '1'));

  // Дать платформе собрать первый онбординг-документ (если стенд считает
  // ekaterina впервые залогиненной)
  await page.waitForFunction(
    () => !document.body.innerText.includes('Формируем документ'),
    { timeout: 30000 },
  ).catch(() => {});
  await page.waitForTimeout(1500);

  // Если онбординг ещё активен — подписываем все 4 общих соглашения
  await signDesktopAgreements(page);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  // --- 01. Заходим в /market/my-orders ---
  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market/my-orders`,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  // Если каталог встретил гейтом — пробуем подписать ещё раз
  await signDesktopAgreements(page);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-my-orders',
    `Раздел «Мои заказы» пайщицы Екатерины. URL: \`${page.url()}\`. Список её заказов строками: товар, дата оформления, сумма с количеством и состояние.`,
  );

  // --- 02. Фильтр «Получены»: переключаем кнопку q-btn-toggle ---
  const receivedBtn = frame.locator('.q-btn-toggle .q-btn').filter({ hasText: /^получены$/i }).first();
  if (await receivedBtn.isVisible().catch(() => false)) {
    await receivedBtn.click();
    await page.waitForTimeout(1200);
    await cleanViteOverlays(page);
    await shot(
      page,
      '02-filter-received',
      `Фильтр-табы по статусу заказа. Выбран таб «Получены» — список сужается до завершённых заказов (статус «Выдан»).`,
    );
  }
};
