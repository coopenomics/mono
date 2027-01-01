// Сценарий: экспорт реестров и документов кооператива в оффлайн-архив.
// Председатель открывает страницу «Экспорт данных», выбирает состав и формат,
// подтверждает запуск кодом из письма (Mailpit) и видит готовый архив.

import { env } from '../../lib/harness.mjs';
import { openChairman } from '../../lib/chairman.mjs';
import { waitForMail } from '../../lib/mailpit.mjs';

export const meta = {
  mode: 'docs',
  feature: 'chairman.dataExport',
  title: 'Экспорт данных',
  docPath: 'new/chairman/data-export.md',
  assetsDir: 'assets/new/chairman/data-export',
  role: 'chairman',
};

async function clearToasts(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

export default async ({ page, context, shot, expect }) => {
  await openChairman(page, context, 'data-export');
  await page.waitForSelector('.data-export-page', { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await clearToasts(page);
  await shot(
    page,
    '01-page',
    'Страница «Экспорт данных»: справка о сроке хранения архива, показатели готовности подтверждения и истории, история экспортов. Кнопка «Экспорт» запускает сборку архива.'
  );

  const start = page.locator('button:has-text("Экспорт")').first();
  await expect(start, 'нет кнопки запуска экспорта').toBeVisible({ timeout: 15000 });
  await start.click();
  await page.waitForSelector('.export-dialog', { timeout: 15000 });
  await page.waitForTimeout(700);
  await shot(
    page,
    '02-builder',
    'Диалог «Экспорт данных»: период, состав экспорта с разделами кооператива, вложение PDF-документов и подписей, формат таблиц Excel или CSV.'
  );

  await page.locator('.q-dialog button:has-text("Подготовить архив")').last().click();
  await page.waitForSelector('.export-confirm', { timeout: 30000 });
  await page.waitForTimeout(800);
  await clearToasts(page);
  await shot(
    page,
    '03-confirm',
    'Подтверждение запуска: платформа отправляет шестизначный код на подтверждённую почту председателя и показывает число выбранных разделов и формат таблиц.'
  );

  const mail = await waitForMail(env.CHAIRMAN_EMAIL, 'Запрошен экспорт данных', { timeoutMs: 90000 });
  const code = (`${mail.text}\n${mail.html}`.match(/\b(\d{6})\b/) ?? [])[1];
  if (!code) throw new Error('в письме о подтверждении экспорта не найден шестизначный код');
  const otp = page.locator('.export-confirm input').first();
  await otp.click();
  await page.keyboard.type(code, { delay: 30 });
  // OtpInput сам отправляет подтверждение по вводу шестого знака — ждём готовый архив.
  await page.waitForSelector('button:has-text("Скачать")', { timeout: 180000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await clearToasts(page);
  await shot(
    page,
    '04-history',
    'Готовый экспорт в истории: дата, состав разделов, формат таблиц, состояние «Готов», размер архива и кнопки «Скачать» и «Удалить».'
  );

  const row = page.locator('.data-export-page tbody tr').first();
  await row.click();
  await page.waitForSelector('.export-drawer', { timeout: 15000 });
  await page.waitForTimeout(1000);
  await clearToasts(page);
  await shot(
    page,
    '05-drawer',
    'Правая панель экспорта: выбранные разделы, параметры запуска, подтверждение, срок хранения, итоги архива (строки, PDF-документы, вложения) и контрольная сумма SHA-256.'
  );
};
