// Сценарий: заказ получен — что видит заказчица после выдачи.
//
// Акт выдачи подписывает оператор на пункте выдачи («Подписать и отправить
// пайщику»), после чего заказ у заказчицы переходит в «Получен». Отдельной
// страницы «Готово к получению» больше нет — состояние заказа видно в «Моих
// заказах», а код получения живёт в разделе «Показать QR».
//
// Фикстура: ekaterina / Смирнова Екатерина Александровна.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { confirmDesktopSign, openMarketPage, overlayFrame } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'),
  );

export const meta = {
  mode: 'docs',
  feature: 'marketplace.issuance',
  cases: ['mkt.iss.happy.02'],
  fixtures: ['ekaterina'],
  prepare: [
    'marketplace:01-l1-accept',
    'marketplace:02-branches',
    'marketplace:03-assign-branches',
    'marketplace:04-supplier',
    'marketplace:05-sign-offer',
    'marketplace-deposits:fund',
  ],
  title: 'Стол заказчика — «Готово к получению»',
  docPath: 'new/marketplace/orderer/receive.md',
  assetsDir: 'assets/new/marketplace/orderer/receive',
  role: 'user',
  fixture: 'ekaterina',
  fixtures: ['ekaterina'],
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
  // Автоподпись каскада выключена: акт выдачи, отправленный оператором на
  // подпись, обязан попасть в кадр, а не подписаться молча при логине.
  await loginAs(page, loadFixture('ekaterina'), { signAgreements: false });
  await pickBranchIfAsked(page);

  // После «Подписать и отправить пайщику» на столе ПВЗ у заказчицы всплывает
  // persistent-оверлей (.app-overlay iframe): акт с фактом выдачи и кнопка «Подписать и получить».
  const gateFrame = overlayFrame(page);
  const receiveBtn = gateFrame.locator('button:has-text("Подписать и получить")').first();
  let gateShown = await receiveBtn.waitFor({ state: 'visible', timeout: 30000 })
    .then(() => true)
    .catch(() => false);
  // Оверлей поднимает лента изменений стола: на первой странице после входа он
  // может не успеть. Без подписи заказчицы выдача не закрывается, и оверлей
  // перекрывает ей все следующие сценарии — открываем стол заказчика и ждём ещё.
  if (!gateShown) {
    await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/market/my-orders`, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    gateShown = await receiveBtn.waitFor({ state: 'visible', timeout: 45000 })
      .then(() => true)
      .catch(() => false);
  }
  // Выдача открыта сценарием issuance-open — акт обязан ждать подписи.
  expect(gateShown, 'оверлей «Подписать и получить» не открылся: акт выдачи не дошёл до заказчицы').toBe(true);

  if (gateShown) {
    await page.waitForTimeout(1000);
    await shot(
      page,
      '01-sign-gate',
      'Подпишите акт: оператор просканировал QR, сверил и взвесил имущество и отправил акт на подпись. Заказчица видит состав и сумму по факту выдачи — если оператор корректировал количество или цену, здесь видны именно фактические числа. Кнопка «Подписать и получить» закрывает выдачу.',
    );

    await receiveBtn.click();
    await confirmDesktopSign(page, { max: 4, firstTimeout: 15000 });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 4; i++) {
      const dlgSign = page.locator('.q-dialog button:has-text("Подписать")').last();
      if (!(await dlgSign.count())) break;
      await dlgSign.click({ force: true }).catch(() => {});
      await page.waitForTimeout(2500);
    }
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await cleanViteOverlays(page);
  }

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market/my-orders`,
    'Мои заказы',
    { timeout: 90000 },
  );
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '02-order-received',
    'Заказ после подписи акта: состояние «Акт подписан — выдаётся», на карточке количество, сумма и пункт выдачи. Выдачу закрывает оператор на участке, после этого заказ переходит в «Получен». Табы показывают заказы по стадиям — от ожидания поставщика до полученных.',
    {
      expect: async () => {
        await expect(frame.locator('text=Акт подписан').first()).toBeVisible({ timeout: 20000 });
        // Сумму не сверяем числом: она зависит от количества в заказе и от
        // размера членского взноса. Проверяем, что карточка заказа на месте и
        // сумма вообще показана.
        const card = frame.locator('text=Яблочный сок').first();
        await expect(card).toBeVisible({ timeout: 20000 });
        await expect(frame.locator('text=₽').first()).toBeVisible({ timeout: 20000 });
      },
    },
  );
};
