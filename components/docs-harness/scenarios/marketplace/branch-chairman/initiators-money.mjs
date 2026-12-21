// Сценарий: Стол ПВЗ → «Инициаторы участка» глазами председателя участка krg
// (задача 99D-31). Договор участия в хозяйственной деятельности, паевой
// взнос деньгами, история взносов с документом в панели справа и раздел
// «Инициаторы участка» с итогами участка.
//
// Фикстура: chairkrg (председатель участка krg). Договор на стенде может быть
// уже подписан прежним прогоном — тогда кадр договора пропускается.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, dismissOnboardingDialogs, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { closeFrameDialog, confirmDesktopSign, openMarketPage } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

export const meta = {
  title: 'Инициаторы участка — договор участия и паевой взнос деньгами',
  docPath: 'new/marketplace/branch-chairman/initiators-money.md',
  assetsDir: 'assets/new/marketplace/branch-chairman/initiators-money',
  role: 'user',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  mode: 'docs',
  feature: 'marketplace.order',
  cases: ['mkt.order.invest.ui.01', 'mkt.order.invest.ui.02', 'mkt.order.invest.ui.03'],
};

async function openTab(page, frame, label) {
  await frame.locator(`.page-tabs button:has-text("${label}"), [role="tab"]:has-text("${label}"), button:has-text("${label}")`).first().click();
  await page.waitForTimeout(800);
}

async function openPage(page) {
  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/initiators`,
    null,
    { timeout: 90000 },
  );
  await pickBranchIfAsked(page);
  await page.waitForTimeout(1500);
  await dismissOnboardingDialogs(page);
  await cleanViteOverlays(page);
  return frame;
}

export default async ({ page, shot, expect }) => {
  const fixture = loadFixture('chairkrg');
  await page.addInitScript(() => localStorage.setItem('harness:noBranchOverlay', '1'));
  await loginAs(page, fixture);
  await dismissOnboardingDialogs(page);
  const frame = await openPage(page);

  // Договор участия: без него страница показывает только договор — текст на
  // странице, кнопка подписи в прилипшем подвале.
  const sign = frame.locator('.doc-sign__foot button:has-text("Подписать договор")').first();
  if (await sign.count()) {
    await frame.locator('.doc-sign__text').first().waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1000);
    await shot(
      page,
      '01-agreement',
      'Без договора участия страница показывает сам договор: текст сформирован заранее и читается на странице, кнопка «Подписать договор» прилипла к низу экрана. Договор подписывается один раз и действует для всех кооперативных участков.',
    );
    await sign.click();
    await confirmDesktopSign(page, { firstTimeout: 15000 });
    await frame.locator('text=Мои взносы').first().waitFor({ state: 'visible', timeout: 120000 });
    await page.waitForTimeout(1500);
  }

  await shot(
    page,
    '03-mine',
    'Раздел «Мои взносы». Пока взносов в участок нет, вместо нулевых плиток — одно пустое состояние; внести паевой взнос можно кнопками «Внести имуществом» и «Внести деньгами» в строке разделов, а вернуть доступное — кнопкой «Вернуть на кошелёк». Со взносами здесь четыре карточки по пути денег — мой взнос, использовано участком, возмещено из экономии, доступно к возврату; ниже история операций со знаками «+» и «−». Пока страница загружается, на месте карточек стоит скелетон.',
    {
      expect: async (p) => {
        await expect(frame.locator('text=Взносов в участок пока нет').or(frame.locator('text=Доступно к возврату')).first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  await frame.locator('button:has-text("Внести деньгами")').first().click();
  const moneyDialog = frame.locator('.q-dialog').last();
  await moneyDialog.locator('input').first().fill('100');
  await page.waitForTimeout(500);
  await shot(
    page,
    '04-money-dialog',
    'Окно паевого взноса деньгами: сумма паевого взноса переводится с главного паевого кошелька на кошелёк договора участия по выбранному участку. Заявление формируется и подписывается при нажатии «Внести деньгами».',
  );
  await moneyDialog.locator('button[type="submit"]').last().click();
  // При нулевом балансе бэкенд сразу возвращает ошибку (тост на `page`) без
  // открытия окна подписи — не ждём sign-sheet 15 с, иначе тост успеет закрыться.
  const toast = page.locator('text=Паевой взнос внесён').or(page.locator('text=Не удалось внести паевой взнос')).first();
  const signSheet = page.locator('.q-dialog:has(.sign-sheet)').last();
  const firstEvent = await Promise.race([
    signSheet.waitFor({ state: 'visible', timeout: 30000 }).then(() => 'sign'),
    toast.waitFor({ state: 'visible', timeout: 30000 }).then(() => 'toast'),
  ]);
  if (firstEvent === 'sign') {
    await confirmDesktopSign(page, { firstTimeout: 10000 });
    await toast.waitFor({ state: 'visible', timeout: 120000 });
  }
  await closeFrameDialog(page, frame);
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  // С 99D-46 таблица истории на вкладке «Мои взносы» стоит без обёртки .initiators__section.
  const row = frame.locator('tbody tr').first();
  if (await row.count()) {
    await shot(
      page,
      '05-history',
      'Карточки паевых взносов и история под ними: мой взнос → использовано участком → возмещено из экономии → доступно к возврату; в истории по строке на паевой взнос деньгами, принятое имущество и возврат на главный паевой кошелёк со знаками «+» и «−». Строка открывает запись справа.',
    );
    await row.click();
    await page.waitForTimeout(1500);
    await shot(
      page,
      '06-history-drawer',
      'Запись истории в панели справа: сумма крупно, дата, номер операции учёта и документ процесса из реестра документов — заявление о трансляции паевого взноса в договор участия.',
    );
    await closeFrameDialog(page, frame);
    await page.waitForTimeout(400);
  }

  await openTab(page, frame, 'Взносы участка');
  await shot(
    page,
    '07-initiators',
    'Раздел «Взносы участка» у председателя участка — общие паевые взносы всех инициаторов: четыре карточки итогов — внесено инициаторами, свободно для расходов (с резервом под незакрытые расходы при наличии), использовано участком, осталось возместить — и ниже таблица инициаторов с колонкой «Не использовано» и статусами («Не использовано», «Выведено», «Идёт возмещение», «Готово к возврату», «Возвращено»). Строка открывает инициатора справа. У участка без инициаторов вместо нулевых плиток — одно пустое состояние.',
    {
      expect: async () => {
        await expect(frame.locator('text=Осталось возместить').or(frame.locator('text=Инициаторов пока нет')).first()).toBeVisible({ timeout: 20000 });
      },
    },
  );
};
