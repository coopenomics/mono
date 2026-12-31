// Сценарий: клиринг, контроль хэша H_n, расшифровка операций, Акты сверки и закрытие периода.
import { loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import {
  ensureFederationEnabled,
  FED,
  seedFederationDemoData,
} from '../../lib/federation.mjs';

export const meta = {
  mode: 'docs',
  feature: 'federation.clearing',
  title: 'Клиринг, сверка и расчёты',
  docPath: 'new/federation/clearing-and-reconciliation.md',
  assetsDir: 'assets/new/federation/clearing-and-reconciliation',
  role: 'chairman',
};

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  await ensureFederationEnabled();
  seedFederationDemoData();

  await openPage(page, FED('clearing'), 'Расшифровка операций');
  await page.waitForSelector('text=Контрольный хэш книги', { timeout: 20000 });
  await page.waitForTimeout(1200);
  await shot(
    page,
    '01-clearing-entries',
    'Раздел «Клиринг и сверка»: подтверждение контрольного хэша H_n, карточки обязательств, лимита и веса W_clear, таблица операций.',
  );

  const entryRow = page.locator('tbody tr').first();
  await expect(entryRow, 'в таблице операций нет записей').toBeVisible({ timeout: 15000 });
  await entryRow.click();
  await page.waitForSelector('text=Операция книги обязательств', { timeout: 15000 });
  await page.waitForTimeout(800);
  await shot(
    page,
    '02-entry-drawer',
    'Правая панель операции книги обязательств: реквизиты операции, хэш первичного двустороннего Акта приёма-передачи и хэш книги H_n.',
  );

  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  const reconciliationsTab = page.locator('text=Акты сверки и расчёты').first();
  await expect(reconciliationsTab, 'нет вкладки «Акты сверки и расчёты»').toBeVisible({ timeout: 15000 });
  await reconciliationsTab.click();
  await page.waitForSelector('text=2026-11', { timeout: 15000 });
  await page.waitForTimeout(900);
  await shot(
    page,
    '03-reconciliations',
    'Вкладка «Акты сверки и расчёты»: история расчётных периодов, нетто-сальдо и платёжные поручения.',
  );

  const closePeriodBtn = page.locator('button:has-text("Закрыть период")').first();
  await expect(closePeriodBtn, 'нет кнопки «Закрыть период»').toBeVisible({ timeout: 15000 });
  await closePeriodBtn.click();
  await page.waitForSelector('text=Закрытие расчётного периода', { timeout: 15000 });
  await page.waitForTimeout(600);
  await shot(
    page,
    '04-close-period-dialog',
    'Окно закрытия расчётного периода и формирования единого двустороннего Акта сверки.',
  );
};
