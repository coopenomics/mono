// Сценарий: orderer-стол «Каталог витрины» (/market/catalog).
// На стенде после reboot:extra + одобрения председателем offer'а
// «Яблочный сок ПК «Восход» (демо)» (Story 3.6) каталог содержит
// один CatalogOfferCard (UX-DR10) в статусе «Опубликовано».

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs } from '../../../lib/harness.mjs';
import { closeFrameDialog, openMarketPage, signDesktopAgreements } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'),
  );

export const meta = {
  mode: 'docs',
  feature: 'marketplace.offer',
  cases: ['mkt.offer.happy.03'],
  prepare: ['marketplace:01-l1-accept', 'marketplace:02-branches', 'marketplace:03-assign-branches', 'marketplace:04-supplier', 'marketplace:05-sign-offer', 'marketplace:06-catalog-offers'],
  title: 'Стол заказчика — каталог витрины',
  docPath: 'new/marketplace/orderer/catalog.md',
  assetsDir: 'assets/new/marketplace/orderer/catalog',
  role: 'user',
  fixture: 'ekaterina',
  fixtures: ['ekaterina', 'sidorov'],
};

async function signAllAgreements(page) {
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
    await page.waitForTimeout(3500);
  }
}

export default async ({ page, shot, expect }) => {
  const fixture = loadFixture('ekaterina');

  await loginAs(page, fixture);
  await page.evaluate(() => localStorage.setItem('harness:noBranchOverlay', '1'));

  await page.waitForFunction(
    () => !document.body.innerText.includes('Формируем документ'),
    { timeout: 30000 },
  ).catch(() => {});
  await page.waitForTimeout(1500);
  await signDesktopAgreements(page);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  const frame = await openMarketPage(page, `${env.APP_PREFIX}/${env.COOPNAME}/market/catalog`, 'Мёд цветочный', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await signDesktopAgreements(page);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-catalog-with-offer',
    'Каталог витрины глазами заказчицы. Сверху — выбранный пункт выдачи, его можно сменить. Карточка предложения показывает фотографию, цену для заказчика, доступный остаток и поставщика; нажатие открывает карточку имущества.',
    {
      expect: async () => {
        // Каталог обязан содержать одобренные предложения: пустая витрина
        // здесь означала бы, что модерация не довела предложения до заказчика.
        await expect(frame.locator('.mp-catalog-offer-card').first()).toBeVisible({ timeout: 20000 });
        await expect(frame.locator('text=Мёд цветочный').first()).toBeVisible({ timeout: 20000 });
      },
    },
  );

  // Карточка предложения: полное описание, фотографии, цена, остаток и кнопка «В корзину».
  await frame.locator("text=Мёд цветочный").first().click();
  await page.waitForURL(/\/market\/offer\//, { timeout: 20000 });
  await frame.locator('.buy-box__add').first().waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(
    page,
    "02-offer-detail",
    "Карточка предложения открывается по клику из каталога: фотографии, полное описание, цена за единицу с учётом целевого членского взноса, поставщик и блок добавления в корзину.",
    {
      expect: async () => {
        await frame.locator("text=Мёд цветочный").first().waitFor({ state: "visible", timeout: 20000 });
        await expect(frame.locator('.buy-box__add').first()).toBeVisible({ timeout: 15000 });
      },
    },
  );

  // Добавление в корзину на странице карточки (без модального окна, 09.12.2026):
  // после нажатия «В корзину» отображается счётчик «− N +»; снимаем позицию
  // обратно, чтобы не оставить лишнюю строку в корзине для order-create.
  await frame.locator('.buy-box__add').first().click();
  await frame.locator('.buy-box__stepper').first().waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(1200);

  await shot(
    page,
    "03-quantity-dialog",
    "После нажатия «В корзину» прямо на карточке открывается счётчик количества «− N +» и кнопка перехода в корзину. Итоговая сумма пересчитывается сразу.",
    {
      expect: async () => {
        await expect(frame.locator('.buy-box__stepper').first()).toBeVisible({ timeout: 10000 });
      },
    },
  );

  // Убираем позицию из корзины («−» на единице удаляет строку).
  await frame.locator('.buy-box__step').first().click();
  await frame.locator('.buy-box__add').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
};
