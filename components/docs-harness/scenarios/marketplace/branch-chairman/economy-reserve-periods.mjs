// Сценарий: Стол ПВЗ → «Экономика участка» глазами председателя участка krg.
// Коэффициент экономического участия (99D-23): вкладка «Мои средства» с
// таблицей резерва социально-экономического обеспечения пайщиков по
// получателям и окном строки резерва; вкладка «Итоги месяцев» — текущий месяц
// «идёт» и таблица прогонов; вкладка «Кошелёк участка» — общий кошелёк,
// резерв плановых расходов и распределение. Кошелёк инициатора с 08.11.2026
// живёт только на странице «Инициаторы участка» (a7c13af4515).
//
// Фикстура: chairkrg (председатель участка krg).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, dismissOnboardingDialogs, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { closeFrameDialog, openMarketPage } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

export const meta = {
  title: 'Экономика участка — резерв обеспечения пайщиков и итоги месяцев',
  docPath: 'new/marketplace/branch-chairman/economy-keu.md',
  assetsDir: 'assets/new/marketplace/branch-chairman/economy-keu',
  role: 'user',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  mode: 'docs',
  feature: 'marketplace.order',
  cases: ['mkt.order.keu.ui.02', 'mkt.order.keu.ui.03'],
};

async function openTab(page, frame, label) {
  await frame.locator(`.page-tabs button:has-text("${label}"), [role="tab"]:has-text("${label}"), button:has-text("${label}")`).first().click();
  await page.waitForTimeout(800);
}

export default async ({ page, shot, expect }) => {
  const fixture = loadFixture('chairkrg');
  await page.addInitScript(() => localStorage.setItem('harness:noBranchOverlay', '1'));
  await loginAs(page, fixture);
  await dismissOnboardingDialogs(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/economy`,
    null,
    { timeout: 90000 },
  );
  await pickBranchIfAsked(page);
  await page.waitForTimeout(1500);
  await dismissOnboardingDialogs(page);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-wallet',
    'Вкладка «Кошелёк участка»: общий кошелёк участка, резерв плановых расходов, остаток к распределению и распределённое за месяц. Ниже — движения по общему кошельку.',
    {
      expect: async (p) => {
        await expect(frame.locator('.wallet__title', { hasText: 'Общий кошелёк участка' }).first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  await openTab(page, frame, 'Резерв матпомощи');
  await shot(
    page,
    '02-reserve-table',
    'Вкладка «Резерв матпомощи» (резерв социально-экономического обеспечения пайщиков): над таблицей карточки «Верхний предел на получателя» — его задаёт администратор кооператива — и «Резерв участка в месяц», сумма строк, которая учитывается расходом участка в итоге месяца. Таблица — получатель, резерв в месяц, подано заявлений в текущем месяце, остаток. Строка резерва — верхний предел материальной помощи получателя за месяц. Пока администратор не задал предел, вкладка показывает «Резерв выключен».',
    {
      expect: async () => {
        await expect(
          frame.locator('text=Верхний предел на получателя').or(frame.locator('text=Резерв выключен')).first(),
        ).toBeVisible({ timeout: 20000 });
      },
    },
  );

  const addReserve = frame.locator('button:has-text("Добавить получателя")').first();
  if (await addReserve.count()) {
    await addReserve.click();
    await page.waitForTimeout(600);
    await shot(
      page,
      '03-reserve-dialog',
      'Окно строки резерва: получатель из председателя и доверенных лиц участка, сумма в месяц не выше верхнего предела кооператива. Отказы контракта показываются текстом: выше предела, посторонний получатель, резерв выключен.',
    );
    await closeFrameDialog(page, frame);
    await page.waitForTimeout(400);
  }

  // Заявления на материальную помощь — строки на «Моих средствах»; строка
  // открывает панель процесса справа. Заявлений на стенде может не быть.
  await openTab(page, frame, 'Мои средства');
  const aidRow = frame.locator('.economy__section:has-text("Заявления на материальную помощь") tbody tr').first();
  if (await aidRow.count()) {
    await aidRow.click();
    await page.waitForTimeout(800);
    await shot(
      page,
      '03b-aid-drawer',
      'Заявление на материальную помощь в панели справа: сумма заявления крупно и состояние, налог на доходы и сумма на счёт, реквизиты, ход заявления по шагам — подано, решение совета, выплата кассиром, деньги получены — с датами пройденных шагов. Документов в панели нет: свои документы пайщик смотрит в разделе «Документы».',
      {
        expect: async () => {
          await expect(frame.locator('text=Ход заявления').or(frame.locator('text=Поступит на счёт')).first()).toBeVisible({ timeout: 15000 });
        },
      },
    );
    await closeFrameDialog(page, frame);
    await page.waitForTimeout(400);
  }

  await openTab(page, frame, 'Итоги месяцев');
  await shot(
    page,
    '04-periods',
    'Вкладка «Итоги месяцев»: сверху блок «Текущий месяц» — расходы участка за месяц, стоимость выданных заказов, обеспечительная часть и её превышение над расходами. Ниже — итоги прошедших месяцев: первый итог подводится первого числа после списания обеспечительной части по заказам участка.',
    {
      expect: async () => {
        // Блок текущего месяца — карточки под заголовком «Текущий месяц»
        // (с 10.11.2026; прежняя отметка месяца — слово «идёт»).
        await expect(frame.locator('text=Текущий месяц').first()).toBeVisible({ timeout: 20000 });
      },
    },
  );

  const firstPeriod = frame.locator('.q-table tbody tr').first();
  if (await firstPeriod.count()) {
    await firstPeriod.click();
    await page.waitForTimeout(800);
    await shot(
      page,
      '05-period-details',
      'Состав итога месяца: членский взнос участка и коэффициент экономического участия крупно; факты прогона; расходы — плановые, служебные записки, резерв обеспечения пайщиков, невыплаченная часть прошлого резерва, материальная помощь; распределение — участку, в фонды, инициатору, пайщикам, дефицит; получатель доли инициатора.',
    );
    await closeFrameDialog(page, frame);
  }
};
