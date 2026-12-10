// Сценарий: оператор выдаёт второму пайщику заказ из остатка кооператива.
//
// Отличие от обычной выдачи: цикла поставки не было — имущество лежало на
// складе участка обезличенным остатком и было зарезервировано под заказ в
// момент оформления. Выдаётся оно сразу, а разница между ценой прибытия и
// ценой перепредложения выбывает прочим расходом (уценка).
//
// Фикстура: chairkrg / Иванов Пётр Сергеевич — председатель Красногорск.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, confirmIdentityIfAsked, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { confirmDesktopSign, openMarketPage } from '../../../lib/marketplace-frame.mjs';
import { scanButton, scanOnPvz } from '../../../lib/marketplace-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

// Код получателя — логин пайщика: ручной ввод общего сканера стола (598-62).
const RECEIVER_CODE = 'orderer2';

export const meta = {
  title: 'Стол ПВЗ — выдача заказа из остатка второму пайщику',
  docPath: 'new/marketplace/operator/stock.md',
  assetsDir: 'assets/new/marketplace/operator/stock',
  role: 'user',
  mode: 'docs',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  feature: 'marketplace.stock',
  cases: ['mkt.stock.happy.03'],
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
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/issuance`,
    null,
    { timeout: 60000 },
  );
  await scanButton(page).waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-issuance-board',
    'Поток выдач участка: заказ из остатка стоит в очереди наравне с обычными — для оператора разницы нет, имущество уже на складе.',
  );

  await scanOnPvz(page, RECEIVER_CODE, { matter: 'issuance' });
  await confirmIdentityIfAsked(page, { shot });

  const dialog = frame.locator('[id^="q-portal--dialog--"]').filter({ hasText: 'Открытие выдачи пайщику' }).first();

  await shot(
    page,
    '02-issuance-opened',
    'Выдача открыта по коду второго пайщика: имущество то же самое, но заказ его, и сумма считается по цене перепредложения.',
    {
      preserveNotifications: true,
      expect: async (p) => {
        await expect(p.locator('text=Код не распознан')).toHaveCount(0, { timeout: 15000 });
        await expect(dialog.locator('text=Открытие выдачи пайщику').first()).toBeVisible({ timeout: 20000 });
      },
    },
  );

  await dialog.locator('button:has-text("Отправить пайщику на подпись")').first().click();
  await confirmDesktopSign(page, { max: 4, firstTimeout: 15000 }).catch(() => {});
  await page.waitForTimeout(10000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await cleanViteOverlays(page);

  await shot(
    page,
    '03-issued',
    'Акт выдачи подписан: имущество выдано второму пайщику, а остаток кооператива на складе уменьшился на выданное.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Диалог обязан закрыться — иначе подпись не ушла на сервер.
        await expect(frame.locator('text=Открытие выдачи пайщику')).toHaveCount(0, { timeout: 20000 });
      },
    },
  );
};
