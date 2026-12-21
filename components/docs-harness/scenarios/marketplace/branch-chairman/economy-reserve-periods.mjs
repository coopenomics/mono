// Сценарий: Стол ПВЗ → «Экономика участка» глазами председателя участка krg.
// Коэффициент экономического участия (99D-23, 99D-46): вкладка «Кошелёк участка» —
// общий кошелёк с резервом плановых расходов и движениями; вкладка «Распределение» —
// веса участников и секция «Лимиты материальной помощи» (если потолок задан);
// вкладка «Мои средства» — заявления на материальную помощь; вкладка «Итоги месяцев» —
// текущий месяц, фонд социального обеспечения участка и таблица закрытых месяцев.
// Кошелёк инициатора с 08.11.2026 живёт только на странице «Инициаторы участка».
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
    'Вкладка «Кошелёк участка»: карточка «Общий кошелёк участка» с резервом плановых расходов и свободным остатком, при наличии — строка созревающей обеспечительной части. Ниже — движения по общему кошельку со знаками «+» и «−».',
    {
      expect: async (p) => {
        await expect(frame.locator('.wallet__title', { hasText: 'Общий кошелёк участка' }).first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  // С 99D-46 лимиты материальной помощи команды объединены со вкладкой
  // «Распределение» и скрыты, когда администратор кооператива не задал потолок.
  await openTab(page, frame, 'Распределение');
  await shot(
    page,
    '02-reserve-table',
    'Вкладка «Распределение»: карточки «Доступно к распределению» и «Распределено за месяц», сетка весов и ниже секция «Лимиты материальной помощи» (показывается, когда администратор кооператива задал потолок). В строке заголовка секции указаны потолок и сумма лимитов участка; таблица показывает получателя, лимит в месяц, подано в текущем месяце и доступный остаток.',
    {
      expect: async () => {
        await expect(
          frame.locator('text=Лимиты материальной помощи').or(frame.locator('text=Доступно к распределению')).first(),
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
      'Окно строки лимита материальной помощи: получатель из председателя и доверенных лиц участка, сумма в месяц не выше верхнего предела кооператива. Отказы контракта показываются текстом: выше предела, посторонний получатель, лимит выключен.',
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
    'Вкладка «Итоги месяцев»: сверху блок «Текущий месяц» — расходы участка за месяц, стоимость выданных заказов, обеспечительная часть и её превышение над расходами (или дефицит). Ниже — карточка «Фонд социального обеспечения участка» и компактная таблица закрытых месяцев (подробности и путь денег открываются в правой панели по нажатию на строку).',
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
      'Состав итога месяца в правой панели: членский взнос участка и коэффициент экономического участия крупно; путь денег месяца по шагам; факты месяца; расходы (плановые, служебные записки, материальная помощь, цель резерва); распределение экономии (участку, фондам, инициаторам, пайщикам, фонду социального обеспечения, дефицит).',
    );
    await closeFrameDialog(page, frame);
  }
};
