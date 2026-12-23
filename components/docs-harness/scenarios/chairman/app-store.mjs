// Сценарий: каталог приложений — витрина, установленные, страница и настройки приложения.
// С 26.10.2026 каталог живёт отдельным рабочим столом «Каталог приложений»:
// /:coopname/apps/catalog, /apps/installed, /apps/app/:name и .../settings.
import { env, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'chairman.extensions',
  title: 'Каталог приложений',
  docPath: 'new/chairman/app-store.md',
  assetsDir: 'assets/new/chairman/app-store',
  role: 'chairman',
};

const APPS = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/apps/${p}`;
const MARKETPLACE = encodeURIComponent('@voskhod/marketplace');

export default async ({ page, context, shot }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  await openPage(page, APPS('catalog'), null);
  await page.waitForTimeout(2000);
  await shot(page, '01-showcase', 'Витрина приложений: приложения платформы и каталога с описанием и состоянием — установлено, в разработке, подключено.');

  await openPage(page, APPS('installed'), null);
  await page.waitForTimeout(1500);
  await shot(page, '02-installed', 'Установленные приложения кооператива.');

  await openPage(page, APPS(`app/${MARKETPLACE}`), null);
  await page.waitForTimeout(2000);
  await shot(page, '03-extension', 'Страница приложения: описание, рабочие столы, инструкция и действия — включить, выключить, настроить.');

  await openPage(page, APPS(`app/${MARKETPLACE}/settings`), null);
  await page.waitForTimeout(2000);
  await shot(page, '04-settings', 'Настройки приложения: параметры, которые приложение объявило в каталоге.');
};
