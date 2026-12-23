// Общие действия реестра платежей в сценариях документации.
//
// С 22.12.2026 платёж открывается правым DetailsDrawer (q-dialog с классом
// `.details-drawer`), а не раскрывающейся строкой `tr.expand-row`. Действия
// кассира («Подтвердить» / «Отклонить») живут в подвале панели, загрузка чека
// и отчёт по авансу — в её секциях.

/** Регэксп на сумму: формат ru-RU ставит между разрядами неразрывный пробел. */
export function amountRegex(amount) {
  const source = String(amount)
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s\\u00a0\\u202f]+');
  return new RegExp(source);
}

/** Строка платежа по сумме (например `6 000,00`). */
export function paymentRowByAmount(page, amount) {
  return page.locator('.base-table tbody tr').filter({ hasText: amountRegex(amount) }).first();
}

export function currentDrawer(page) {
  return page.locator('.details-drawer').last();
}

/** Открыть платёж по строке: правая панель с подробностями и действиями. */
export async function openPaymentDrawer(page, row) {
  await row.click();
  await page.waitForSelector('.details-drawer', { timeout: 15000 });
  await page.waitForTimeout(700);
}

export async function closePaymentDrawer(page) {
  const btn = page.locator('.details-drawer__close').last();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(400);
  }
}

/** «Подтвердить» в подвале открытой панели: диалог последствий → «Продолжить». */
export async function confirmPaymentInDrawer(page) {
  const drawer = currentDrawer(page);
  const btn = drawer.locator('.details-drawer__footer button:has-text("Подтвердить")').first();
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  await page.waitForSelector('text=Подтвердить платеж', { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.locator('.q-dialog button:has-text("Продолжить")').last().click();
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
}
