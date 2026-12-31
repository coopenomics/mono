// Сценарий: установка приложения «Федерация» и мастер подключения партнёра по домену.
import { loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import {
  APPS,
  ensureFederationEnabled,
  FED,
  resetFederationDemoData,
} from '../../lib/federation.mjs';

export const meta = {
  mode: 'docs',
  feature: 'federation.connect-peer',
  title: 'Подключение кооператива-партнёра',
  docPath: 'new/federation/connect-peer.md',
  assetsDir: 'assets/new/federation/connect-peer',
  role: 'chairman',
};

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  await ensureFederationEnabled();
  resetFederationDemoData();

  await openPage(page, APPS('app/federation'), null);
  await page.waitForTimeout(1500);
  await shot(
    page,
    '01-app-card',
    'Страница встроенного приложения «Федерация» в каталоге приложений после включения.',
  );

  await openPage(page, FED('graph'), 'Федеративных связей пока нет');
  await page.waitForTimeout(1000);
  await shot(
    page,
    '02-empty-graph',
    'Стартовый экран рабочего стола «Федерация» до подключения первого партнёра.',
  );

  const connectBtn = page.locator('button:has-text("Подключить кооператив")').first();
  await expect(connectBtn, 'нет кнопки «Подключить кооператив»').toBeVisible({ timeout: 15000 });
  await connectBtn.click();
  await page.waitForSelector('.federation-wizard', { timeout: 15000 });
  await page.waitForTimeout(600);

  const domainInput = page.locator('.federation-wizard input').first();
  await domainInput.fill('https://rassvet.coop.example');
  await page.waitForTimeout(400);
  await shot(
    page,
    '03-wizard-step1',
    'Мастер подключения кооператива-партнёра, шаг 1: ввод домена узла и выбор режима манифеста совместимости.',
  );
};
