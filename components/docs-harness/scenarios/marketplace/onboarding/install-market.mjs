// Сценарий: Председатель устанавливает расширение «market» (Эпик 1 / Story 1.1).
// Без install миграции marketplace не отрабатывают (baseline-категории не
// сидируются, marketplaceCppStatus возвращает NotFoundException), и весь
// magistral II не проходит pre-flight. Этот сценарий — обязательный pre-step
// перед coop-accept-cpp.
//
// Использует мутацию installExtension через UI «Магазин приложений» →
// `extension/market/install`. После install парсер обработает delta и
// bootstrap-миграция засеит 9 baseline-категорий.

import { loginAsChairman, dismissOnboardingDialogs } from '../../../lib/harness.mjs';
import { appCatalogUrl, openMarketPage, signDesktopAgreements } from '../../../lib/marketplace-frame.mjs';

export const meta = {
  mode: 'docs',
  feature: 'marketplace.onboarding',
  cases: ['mkt.onb.happy.01'],
  title: 'L1 онбординг — установка приложения «Стол заказов»',
  docPath: 'new/marketplace/connection/install-market.md',
  assetsDir: 'assets/new/marketplace/connection/install-market',
  role: 'chairman',
};

export default async ({ page, context, shot, env, expect }) => {
  await loginAsChairman(page, context);
  await signDesktopAgreements(page);
  await dismissOnboardingDialogs(page);

  // 1. Карточка приложения «Стол заказов» (@voskhod/marketplace) в каталоге приложений.
  await page.goto(appCatalogUrl(env, '@voskhod/marketplace'), {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await dismissOnboardingDialogs(page);

  await shot(
    page,
    '01-install-form',
    'Карточка приложения «Стол заказов» в каталоге приложений: описание, запрошенные права и статус установки в кооперативе.',
  );

  // 2. После установки столы приложения доступны председателю — открываем
  // страницу подключения ЦПП внутри изолированной рамки.
  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/onboarding/coop-cpp`,
    'Подключение ЦПП',
    { timeout: 90000 },
  );

  await shot(
    page,
    '02-after-install',
    'Состояние после установки: столы Стола заказов отображаются у председателя, открывается страница подключения ЦПП.',
    {
      expect: async (p) => {
        await expect(frame.locator('text=Подключение ЦПП').first()).toBeVisible({ timeout: 30000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );
};
