// Сценарий: Стол председателя кооператива → обзорная экскурсия по marketplace URLs.
// Делает login как chairman (`ant`/`ivanov@example.com`), затем напрямую
// goto к каждому marketplace-маршруту и снимает что вышло.
//
// На текущем стенде session.loadComplete зависает на 5с (init-wallet падает),
// поэтому waitForURL после клика «Войти» бесполезен — используем waitForTimeout
// и goto. После клика «Войти» token успевает сохраниться в IndexedDB, что
// позволяет последующим goto'ам захватить authenticated layout (хедер).

import { cleanViteOverlays, clickMenu, env, loginAsChairman } from '../../../lib/harness.mjs';

export const meta = {
  title: 'Стол председателя ПК: экскурсия по marketplace',
  docPath: 'new/marketplace/chairman/dashboard.md',
  assetsDir: 'assets/new/marketplace/chairman/dashboard',
  role: 'chairman',
};

// Маршруты Стола председателя; «Каталог приложений» вынесен в отдельный стол «Приложения» (/:coopname/apps).
const CHAIRMAN_MENU = [
  { name: '01-onboarding',         text: 'Онбординг',           caption: 'Онбординг: подписание соглашений и активация кооператива' },
  { name: '02-approvals',          text: 'Запросы одобрений',   caption: 'Запросы одобрений: входящие действия пайщиков, ждущие подписи председателя' },
  { name: '03-extensions',         path: '/apps',               caption: 'Каталог приложений (отдельный стол «Приложения» в переключателе столов): установка и настройка приложений кооператива' },
  { name: '04-system-settings',    text: 'Стартовые страницы',  caption: 'Стартовые страницы: настройка маршрутов после входа для ролей' },
  { name: '05-members',            text: 'Члены совета',        caption: 'Члены совета: реестр и роли совета кооператива' },
  { name: '06-branches',           text: 'Кооперативные Участки', caption: 'Кооперативные Участки: реестр ПВЗ (Красногорск / Одинцово / Мытищи)' },
  { name: '07-register-payments',  text: 'Регистрационные взносы', caption: 'Регистрационные взносы: тарифы вступления и членства' },
  { name: '08-cooperative-key',    text: 'Ключ кооператива',    caption: 'Ключ кооператива: ротация active-ключа председательской подписи' },
  { name: '09-payment-provider',   text: 'Провайдер платежей',  caption: 'Провайдер платежей: настройка интеграции для приёма платежей' },
  { name: '10-contacts',           text: 'Контакты кооператива', caption: 'Контакты кооператива: реквизиты для писем и счетов' },
];

export default async ({ page, shot, context }) => {
  // Вход через harness: с 24.09.2026 форма по ключу требует задать пароль,
  // а второй фактор приходит письмом — loginAsChairman знает оба шага.
  await loginAsChairman(page, context);
  // Harness escape hatch: отключаем branch-overlay, чтобы снять все разделы
  // Стола председателя без процедуры выбора КУ.
  await page.evaluate(() => localStorage.setItem('harness:noBranchOverlay', '1'));
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/chairman`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  await cleanViteOverlays(page);
  await shot(page, '00-after-login', 'Сразу после клика «Войти» — председатель попадает на онбординг Стола председателя. Слева — меню всех разделов (Онбординг, Запросы одобрений и др.); «Каталог приложений» вынесен в отдельный стол «Приложения».');

  // --- Обход меню председателя кликом по пункту, чтобы не триггерить branch-overlay.
  // Пропуск ненайденного пункта запрещён: раньше сценарий на этом месте писал
  // warning и снимал один и тот же экран под десятью именами.
  let onOtherWorkspace = false;
  for (const item of CHAIRMAN_MENU) {
    if (item.path) {
      await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}${item.path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(3000);
      await cleanViteOverlays(page);
      await shot(page, item.name, item.caption);
      onOtherWorkspace = true;
      continue;
    }
    if (onOtherWorkspace) {
      await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/chairman`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(2000);
      onOtherWorkspace = false;
    }
    await clickMenu(page, item.text);
    await page.waitForTimeout(4500);
    await cleanViteOverlays(page);
    await shot(page, item.name, item.caption);
  }
};
