// Сценарий: реестр платежей — первая страница стола кассира. По утверждённой записке заведены
// исходящие платежи; кассир подтверждает выдачу аванса пайщику. Повторный
// прогон аванс второй раз не выдаёт: подтверждённый платёж только смотрится.

import { env, loginAsChairman } from '../../lib/harness.mjs';
import { runPrepare } from '../../lib/prepare.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import {
  amountRegex,
  confirmPaymentInDrawer,
  currentDrawer,
  openPaymentDrawer,
  paymentRowByAmount,
} from '../../lib/payments.mjs';

export const meta = {
  mode: 'docs',
  feature: 'cashier.desk',
  title: 'Реестр платежей кассира',
  docPath: 'new/cashier/payments.md',
  assetsDir: 'assets/new/cashier/payments',
  role: 'chairman',
  fixtures: ['ivanpetrov'],
  prepare: ['expenses:01-proposal'],
};

const PAYMENTS = () => `${env.APP_PREFIX}/${env.COOPNAME}/cashier/payments`;

export default async ({ page, context, shot, expect }) => {
  runPrepare(['expenses:02-council'], { log: (m) => console.log(`    ${m}`) });

  await loginAsChairman(page, context);
  await settleAfterLogin(page);
  await openPage(page, PAYMENTS(), 'Платеж');
  await page.waitForTimeout(1500);
  const org = paymentRowByAmount(page, '6 000,00');
  await expect(org, 'в реестре платежей стола кассира нет платежа по записке').toBeVisible({ timeout: 30000 });
  await shot(page, '01-payments', 'Реестр платежей стола кассира: по каждой строке утверждённой записки заведён исходящий платёж, кассир подтверждает оплату.');

  const advance = paymentRowByAmount(page, '1 500,00');
  await expect(advance, 'нет платежа аванса пайщику').toBeVisible({ timeout: 30000 });
  const confirm = advance.locator('button:has-text("Подтвердить")');
  if (await confirm.count()) {
    // Право подтверждать оплату стол кассира берёт у себя, а не у стола совета.
    await openPaymentDrawer(page, advance);
    await shot(page, '02-advance-payment', 'Платёж аванса под отчёт: кассир переводит деньги пайщику и подтверждает оплату.');
    await confirmPaymentInDrawer(page);
  } else {
    await openPaymentDrawer(page, advance);
  }
  await expect(
    page.locator('.base-table tbody tr').filter({ hasText: amountRegex('1 500,00') }).locator('button:has-text("Подтвердить")'),
    'аванс не подтвердился',
  ).toHaveCount(0, { timeout: 30000 });
  // Шаг «Отчёт пайщика» после выдачи: потраченная сумма заполнена выданным
  // авансом, а не нулём.
  const spent = currentDrawer(page).locator('.report-advance__amount input').first();
  if (await spent.count()) {
    await expect(spent, 'потраченная сумма не заполнена авансом').toHaveValue(/1[\s\u00a0]?500/, { timeout: 30000 });
  }
  await shot(page, '03-advance-paid', 'Аванс выдан: платёж подтверждён, пайщик отчитывается по нему в своих платежах.');
};
