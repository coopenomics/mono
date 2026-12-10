// Сценарий: страница приложения «Стол образования» (@voskhod/edubridge) в
// разделе «Приложения». На стенде приложение установлено из каталога
// (.github/actions/core-apps), до фаз засева. После установки у председателя
// стол администратора образования открывается на странице подключения ЦПП.
//
// Группа L0 сюиты: идёт на девственном стенде, до фаз засева.

import { loginAsChairman, signOnboardingAgreements } from '../../../lib/harness.mjs';
import { EDU, appCatalogUrl, openAppPage, openPage, settleAfterLogin } from '../../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'edubridge.onboarding',
  title: 'Установка приложения «Образование»',
  docPath: 'new/edubridge/admin/install.md',
  assetsDir: 'assets/new/edubridge/admin/install',
  role: 'chairman',
};

export default async ({ page, context, shot, env, expect }) => {
  await loginAsChairman(page, context);
  await signOnboardingAgreements(page);
  await settleAfterLogin(page);

  // 1. Страница приложения каталога в разделе «Приложения».
  await openPage(page, appCatalogUrl(env, '@voskhod/edubridge'), null);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await shot(page, '01-install-form', 'Каталог приложений, страница приложения «Стол образования»: описание, права ядра и состояние установки.');

  // 2. После установки у председателя открыт стол администратора образования —
  //    первая доступная страница: подключение ЦПП советом.
  const frame = await openAppPage(page, EDU.admin('configure'), 'Положение о ЦПП «Образование»');
  await shot(page, '02-after-install', 'После установки у председателя открыт стол администратора образования и страница подключения ЦПП: совет утверждает положение, оферты и договор.', {
    expect: async (p) => {
      await expect(frame.locator('text=Положение о ЦПП «Образование»').first()).toBeVisible({ timeout: 30000 });
      await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
    },
  });
};
