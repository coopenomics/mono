// Сценарий: оператор правит факт выдачи — количество и цену — и сверяет,
// как пересчитываются деньги.
//
// Расхождения бывают трёх видов и комбинируются: привезли меньше заказанного
// (недоприём), заказчик забрал меньше принятого (недовыдача), имущество
// отпускается по другой цене. Все три правятся в одной таблице сверки, и
// именно от них считается, вернутся ли деньги в кошелёк Стола заказов или
// придётся доплатить с паевого.
//
// Сценарий НИЧЕГО НЕ ПОДПИСЫВАЕТ: диалог закрывается отменой, заказ остаётся
// нетронутым. Иначе он переопределил бы количество и сумму заказа, от которых
// дальше считаются возврат и остаток склада — вся ветка после выдачи поехала
// бы на других числах.
//
// Фикстура: chairkrg / Иванов Пётр Сергеевич — председатель Красногорск.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, confirmIdentityIfAsked, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { openMarketPage } from '../../../lib/marketplace-frame.mjs';
import { scanButton, scanOnPvz } from '../../../lib/marketplace-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

// Код получателя — логин пайщика: ручной ввод общего сканера стола (598-62).
const RECEIVER_CODE = 'ekaterina';

export const meta = {
  title: 'Стол ПВЗ — правка количества и цены при выдаче',
  assetsDir: 'assets/new/marketplace/operator/issuance-correction',
  role: 'user',
  mode: 'docs',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  feature: 'marketplace.issuance',
  cases: ['mkt.iss.side.07'],
  prepare: [
    'marketplace:01-l1-accept',
    'marketplace:02-branches',
    'marketplace:03-assign-branches',
    'marketplace:04-supplier',
    'marketplace:05-sign-offer',
    'marketplace-deposits:fund',
  ],
};

/** «1 234,56 ₽» → 1234.56. Пробелы бывают неразрывными, дробная часть — с запятой. */
const parseMoney = (text) =>
  Number.parseFloat(
    String(text)
      .replace(/ | |\s/g, '')
      .replace('₽', '')
      .replace(',', '.')
  );

/**
 * Значение строки сводки акта по её подписи. Сводка — общая ActSummaryCard:
 * строки расчёта `.act-summary__line`, итог крупно — `.act-summary__total`.
 */
async function sumByLabel(dialog, label) {
  const total = dialog.locator('.act-summary__total').filter({ hasText: label }).first();
  if ((await total.count()) > 0) {
    return parseMoney(await total.locator('.act-summary__total-amount').innerText());
  }
  const row = dialog.locator('.act-summary__line').filter({ hasText: label }).first();
  if ((await row.count()) === 0) return null;
  return parseMoney(await row.locator('.act-summary__line-value').innerText());
}

/**
 * Ввод в поле факта: 0 — количество, 1 — цена за единицу.
 *
 * После ввода ждём, пока итог к оплате перестанет совпадать с прежним:
 * пересчёт идёт на реактивности, и фиксированная пауза его не гарантирует —
 * читать сумму сразу после ввода значит читать доредактированное состояние.
 */
async function setFactField(dialog, index, value, prevTotal) {
  const input = dialog.locator('.act-lines__cell input[type="number"]').nth(index);
  await input.click();
  await input.fill(String(value));
  await input.blur();
  if (prevTotal !== undefined && prevTotal !== null) {
    for (let i = 0; i < 40; i++) {
      const now = await sumByLabel(dialog, 'Итого к оплате');
      if (now !== null && Math.abs(now - prevTotal) > 0.001) return now;
      await dialog.page().waitForTimeout(250);
    }
  }
  await dialog.page().waitForTimeout(1000);
  return sumByLabel(dialog, 'Итого к оплате');
}

export default async ({ page, shot, expect }) => {
  await loginAs(page, loadFixture('chairkrg'));
  await pickBranchIfAsked(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/issuance`,
    null,
    { timeout: 60000 },
  );
  await scanButton(page).waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  // Открываем выдачу тем же штатным путём, что и обычный сценарий: по коду
  // получателя. Камеры в harness нет — используется ручной ввод.
  await scanOnPvz(page, RECEIVER_CODE, { matter: 'issuance' });
  await confirmIdentityIfAsked(page, { shot });

  const dialog = frame.locator('[id^="q-portal--dialog--"]').filter({ hasText: 'Открытие выдачи пайщику' }).first();
  await expect(dialog.locator('text=Открытие выдачи пайщику').first()).toBeVisible({ timeout: 20000 });

  const qtyInput = dialog.locator('.act-lines__cell input[type="number"]').first();
  const priceInput = dialog.locator('.act-lines__cell input[type="number"]').nth(1);
  const plannedQty = Number.parseFloat(await qtyInput.inputValue());
  const unitPrice = Number.parseFloat(await priceInput.inputValue());
  const baseTotal = await sumByLabel(dialog, 'Итого к оплате');

  await shot(
    page,
    '01-fact-as-planned',
    'Выдача открыта без расхождений: факт совпадает с планом. Внизу — себестоимость, членский взнос и итог к оплате; ни возврата, ни доплаты в списке нет, потому что расхождения нет.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Сверка бессмысленна, если заказ пуст или цена нулевая — тогда любой
        // пересчёт ниже сойдётся сам собой и ничего не проверит.
        expect(plannedQty).toBeGreaterThan(0);
        expect(unitPrice).toBeGreaterThan(0);
        expect(baseTotal).toBeGreaterThan(0);
      },
    },
  );

  // ── Цена снижена: имущество приняли хуже ожидаемого ──────────────────────
  const cheaperTotal = await setFactField(dialog, 1, (unitPrice / 2).toFixed(2), baseTotal);

  await shot(
    page,
    '02-cheaper',
    'Цена за единицу снижена: итог к оплате уменьшился вместе с ней. Цена — самостоятельное расхождение, количество при этом не менялось.',
    {
      preserveNotifications: true,
      expect: async () => {
        expect(cheaperTotal).toBeLessThan(baseTotal);
      },
    },
  );

  // ── Цену поднять нельзя ──────────────────────────────────────────────────
  // Форма обрезает цену до цены приёмки: поднять её при выдаче нельзя, отказали
  // бы и сервер, и контракт. Набранное вдвое большее значение возвращается к
  // потолку, итог — к исходному.
  await setFactField(dialog, 1, (unitPrice * 2).toFixed(2), cheaperTotal);
  // Потолок форма применяет после ввода, на реактивности: итог успевает
  // сдвинуться от уценённого раньше, чем цена вернётся к потолку. Читать поле
  // сразу значит прочесть набранное (съёмка 43891637144: ждали 200, прочли
  // 400), поэтому ждём, пока поле покажет цену приёмки, и только тогда берём итог.
  for (let i = 0; i < 40; i++) {
    if (Number.parseFloat(await priceInput.inputValue()) === unitPrice) break;
    await page.waitForTimeout(250);
  }
  const cappedPrice = Number.parseFloat(await priceInput.inputValue());
  const dearerTotal = await sumByLabel(dialog, 'Итого к оплате');

  await shot(
    page,
    '03-dearer',
    'Оператор пробует поднять цену выше цены приёмки: форма возвращает её к потолку, итог к оплате равен исходному. Цена при выдаче только снижается — уценкой.',
    {
      preserveNotifications: true,
      expect: async () => {
        expect(cappedPrice).toBe(unitPrice);
        expect(dearerTotal).toBe(baseTotal);
      },
    },
  );

  // ── Гард: выдать больше принятого нельзя ─────────────────────────────────
  // Форма не даёт даже набрать лишнее: введённое количество обрезается по
  // принятому на склад. Бейдж «Больше принятого» остаётся для случая, когда
  // превышение приходит уже готовым с сервера — например, остаток уменьшился
  // после открытия выдачи.
  await setFactField(dialog, 1, unitPrice, dearerTotal);
  const restoredTotal = await sumByLabel(dialog, 'Итого к оплате');
  await setFactField(dialog, 0, plannedQty + 5);
  const cappedQty = Number.parseFloat(await qtyInput.inputValue());
  const cappedTotal = await sumByLabel(dialog, 'Итого к оплате');

  await shot(
    page,
    '04-over-accepted',
    'Оператор пробует выдать больше, чем принято на склад: количество обрезается до принятого. Физически этого имущества на участке нет, и набрать его в акт нельзя.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Обрезано ровно до принятого, а не просто «как-то уменьшено».
        expect(cappedQty).toBe(plannedQty);
        // И деньги от несостоявшегося превышения не выросли.
        expect(cappedTotal).toBe(restoredTotal);
      },
    },
  );

  // ── Позиция снята с выдачи ───────────────────────────────────────────────
  // Снятая позиция не выдаётся сегодня, но и не возвращается: расчёт возврата
  // идёт только по включённым позициям. Деньги пайщика остаются в резерве
  // заказа, имущество — на складе участка. Возврат — это другая ситуация:
  // позиция выдаётся, но на меньшую сумму (следующий шаг).
  await setFactField(dialog, 0, plannedQty);
  await dialog.locator('.act-lines__cell .q-checkbox').first().click();
  await page.waitForTimeout(2000);

  const droppedTotal = await sumByLabel(dialog, 'Итого к оплате');
  const droppedRefund = await sumByLabel(dialog, 'Вернётся в кошелёк Стола заказов');
  // «Остаётся на складе» — факт сводки (ActSummaryCard.facts), не строка расчёта.
  const leftOnStock = dialog.locator('.act-summary__facts').filter({ hasText: 'Остаётся на складе' });

  await shot(
    page,
    '05-position-dropped',
    'Позиция снята с выдачи: к оплате не остаётся ничего, и в сводке акта появляется строка «Остаётся на складе». Возврата здесь нет — снятая позиция просто не выдаётся сегодня, деньги пайщика остаются в резерве заказа.',
    {
      preserveNotifications: true,
      expect: async () => {
        expect(droppedTotal).toBe(0);
        // Именно отложенная выдача, а не возврат: расчёт возврата идёт только
        // по позициям, которые выдаются.
        expect(droppedRefund).toBeNull();
        await expect(leftOnStock.first()).toBeVisible({ timeout: 10000 });
      },
    },
  );

  // ── Позиция выдаётся, но на нулевое количество ───────────────────────────
  // Вот это уже возврат: позиция в выдаче, а забрать по ней нечего — вся
  // сумма уходит обратно в кошелёк Стола заказов. Подписать такой акт нельзя,
  // и форма об этом честно предупреждает.
  await dialog.locator('.act-lines__cell .q-checkbox').first().click();
  await page.waitForTimeout(2000);
  await setFactField(dialog, 0, 0);
  await page.waitForTimeout(1500);

  const zeroTotal = await sumByLabel(dialog, 'Итого к оплате');
  const zeroRefund = await sumByLabel(dialog, 'Вернётся в кошелёк Стола заказов');

  await shot(
    page,
    '06-zero-quantity',
    'Позиция остаётся в выдаче, но количество нулевое: к оплате ничего. Подписать акт на ноль нельзя — окно закрывает отправку на подпись.',
    {
      preserveNotifications: true,
      expect: async () => {
        expect(zeroTotal).toBe(0);
        // Строка возврата в сводке скрыта по слову владельца 02.11.2026
        // (SHOW_MONEY_FLOW_LINES); акт на ноль отправить на подпись нельзя.
        expect(zeroRefund).toBeNull();
        await expect(dialog.locator('button:has-text("Отправить пайщику на подпись")').first()).toBeDisabled({ timeout: 10000 });
      },
    },
  );

  // Возвращаем план и уходим без подписи: заказ должен остаться нетронутым
  // для следующих сценариев цепочки.
  await setFactField(dialog, 0, plannedQty);
  await page.waitForTimeout(1000);
  await dialog.locator('button:has-text("Отмена"), button:has-text("Закрыть")').first().click();
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '07-closed-without-signing',
    'Диалог закрыт без подписи: правка факта сама по себе ничего не меняет — пока акт не подписан, заказ остаётся в прежнем состоянии.',
    {
      preserveNotifications: true,
      expect: async () => {
        await expect(frame.locator('text=Открытие выдачи пайщику')).toHaveCount(0, { timeout: 15000 });
      },
    },
  );
};
