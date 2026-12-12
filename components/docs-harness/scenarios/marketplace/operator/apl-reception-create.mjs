// Сценарий: оператор участка принимает партию поставщика.
//
// Приёмка начинается со сканирования QR-кода поставщика — код подтверждает его
// личность и состав партии. В harness камеры нет, поэтому используем штатный
// ручной ввод («Или введите код вручную»): это тот же путь, которым оператор
// пользуется, когда камера недоступна.
//
// Код поставщика показывается на его столе кнопкой «Мой код для ПВЗ».
// Оператор читает его общим сканером стола — кнопкой «Сканировать» в шапке
// (598-62); сервер узнаёт поставщика и ведёт на приёмку. Ручной ввод
// оператора понимает логин пайщика — его и вводим.
//
// Фикстура: chairkrg / Иванов Пётр Сергеевич — председатель Красногорск,
// он же оператор участка на стенде.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { openMarketPage } from '../../../lib/marketplace-frame.mjs';
import { openScanner, pickMatterIfAsked, scanButton, submitCode } from '../../../lib/marketplace-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

const SUPPLIER_CODE = 'ivanpetrov';

/**
 * Партия приходит не такой, какой её заказали: поставщик привёз на единицу
 * меньше и товар приняли дешевле объявленного. Оба расхождения оператор
 * фиксирует в одной сверке, и от них считается, сколько вернётся заказчику.
 *
 * Заказ — 10 единиц по 250 ₽. Принимаем 9 по 200 ₽: 9 × 200 = 1800 ₽ вместо
 * 2500 ₽, и разница вместе с частью членского взноса возвращается пайщице.
 */
const FACT_QUANTITY = 9;
export const FACT_UNIT_PRICE = 200;

export const meta = {
  title: 'Стол ПВЗ — приёмка партии поставщика',
  docPath: 'new/marketplace/operator/reception-flow.md',
  assetsDir: 'assets/new/marketplace/operator/reception-flow',
  role: 'user',
  mode: 'docs',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  feature: 'marketplace.supply',
  cases: ['mkt.supply.happy.01'],
  prepare: [
    'marketplace:01-l1-accept',
    'marketplace:02-branches',
    'marketplace:03-assign-branches',
    'marketplace:04-supplier',
    'marketplace:05-sign-offer',
    'marketplace-deposits:fund',
  ],
};

export default async ({ page, shot, expect }) => {
  await loginAs(page, loadFixture('chairkrg'));
  await pickBranchIfAsked(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/reception`,
    null,
    { timeout: 60000 },
  );
  await scanButton(page).waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-expected-shipments',
    'Ожидаемые поставки участка: карточка поставщика, состав партии и сумма поставки. Пока партия не принята, она числится за поставщиком.',
    {
      expect: async (p) => {
        // Партия, собранная поставщиком, обязана дойти до участка.
        await expect(frame.locator('text=Ожидает приёмки').first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  const scanDialog = await openScanner(page);
  await page.waitForTimeout(1000);

  await shot(
    page,
    '02-scan-dialog',
    'Окно общего сканера стола: оператор наводит камеру на код поставщика либо вводит код вручную — например когда поставщик показывает его с распечатки.',
  );

  await submitCode(page, scanDialog, SUPPLIER_CODE);
  await scanDialog.waitFor({ state: 'hidden', timeout: 20000 });
  await pickMatterIfAsked(page, 'reception');
  await page.waitForTimeout(3000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await cleanViteOverlays(page);

  await expect(frame.locator('text=Приёмка имущества поставщика').first()).toBeVisible({ timeout: 15000 });

  // Правим факт: количество и цену. Поля управляемые — без blur модель
  // остаётся с прежним значением, и акт уйдёт на заказанных числах при
  // внешне правильном экране.
  // Таблица позиций окна (ActLinesTable): галка позиции, «Заказано» — текст,
  // числовые поля в строке — «Принять» и «Цена». Галка — тоже input
  // (скрытый checkbox), поэтому берём только числовые.
  const factInputs = frame.locator('.act-lines__cell input[type="number"]');
  const qtyInput = factInputs.nth(0);
  const priceInput = factInputs.nth(1);
  await qtyInput.click();
  await qtyInput.fill(String(FACT_QUANTITY));
  await qtyInput.blur();
  await page.waitForTimeout(500);
  await priceInput.click();
  await priceInput.fill(String(FACT_UNIT_PRICE));
  await priceInput.blur();
  await page.waitForTimeout(800);
  await cleanViteOverlays(page);

  await shot(
    page,
    '03-reception-check',
    `Сверка с фактом: поставщик привёз ${FACT_QUANTITY} единиц вместо заказанных десяти, и принимают их по ${FACT_UNIT_PRICE} ₽ вместо 250 ₽. Оба расхождения оператор фиксирует здесь; снятая галка означала бы, что позицию не принимают вовсе.`,
    {
      preserveNotifications: true,
      expect: async () => {
        // Значения обязаны быть в модели, а не только на экране: от них
        // считается и сумма акта, и возврат заказчику.
        expect(await qtyInput.inputValue()).toBe(String(FACT_QUANTITY));
        expect(await priceInput.inputValue()).toBe(String(FACT_UNIT_PRICE));
        await expect(frame.locator('text=Приёмка имущества поставщика').first()).toBeVisible({ timeout: 15000 });
      },
    },
  );

  await frame.locator('button:has-text("Отправить на подпись")').first().click();
  await page.waitForTimeout(8000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await cleanViteOverlays(page);

  await shot(
    page,
    '04-acts-created',
    'Сверенные количества и цены отправлены поставщику на подпись. Поставщик подписывает акт приёма-передачи, а закрывающую подпись ставит председатель участка — только после этого имущество оприходуется на склад.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Диалог приёмки обязан закрыться: иначе акты не создались.
        await expect(frame.locator('text=Приёмка имущества поставщика')).toHaveCount(0, { timeout: 20000 });
      },
    },
  );
};
