// Сценарий: реестр платежей кооператива — кассирская страница стола кассира,
// на которой председатель подтверждает входящий паевой взнос пайщика
// (фаза soviet:03-payment). Маршрут `/soviet/payments` снят 01.11.2026:
// реестр живёт на столе кассира (`/cashier/payments`).

import { env, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import { currentDrawer, openPaymentDrawer } from '../../lib/payments.mjs';

export const meta = {
  mode: 'docs',
  feature: 'soviet.payments',
  title: 'Реестр платежей',
  docPath: 'new/council/payments.md',
  assetsDir: 'assets/new/council/payments',
  role: 'chairman',
  fixtures: ['ivanpetrov'],
  prepare: ['soviet:03-payment'],
};

const SOVIET = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/soviet/${p}`;

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);
  await openPage(page, `${env.APP_PREFIX}/${env.COOPNAME}/cashier/payments`, 'Платеж');
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, '01-registry', 'Реестр платежей: пайщик, дата, сумма, тип платежа, направление и состояние. Входящие — взносы пайщиков, исходящие — выплаты по решениям совета.');

  const row = page.locator('.base-table tbody tr').filter({ hasText: 'Петров' }).filter({ has: page.locator('button:has-text("Подтвердить")') }).first();
  await expect(row, 'нет входящего платежа Петрова в ожидании: фаза soviet:03-payment').toBeVisible({ timeout: 30000 });
  await openPaymentDrawer(page, row);
  await shot(page, '02-payment', 'Правая панель платежа: назначение, реквизиты и сумма. Кнопка «Подтвердить» означает, что деньги пришли на счёт кооператива.');

  await currentDrawer(page).locator('.details-drawer__footer button:has-text("Подтвердить")').first().click();
  await page.waitForSelector('text=Подтвердить платеж', { timeout: 15000 });
  await page.waitForTimeout(500);
  await shot(page, '03-confirm', 'Подтверждение платежа кассиром.');
  await page.locator('.q-dialog button:has-text("Продолжить")').last().click();
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await shot(page, '04-paid', 'Платёж подтверждён: паевой взнос зачислен на кошелёк пайщика, состояние платежа сменилось.');
};
