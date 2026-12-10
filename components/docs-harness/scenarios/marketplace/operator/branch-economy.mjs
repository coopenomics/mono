// Сценарий: председатель участка смотрит накопленные членские взносы и
// распределяет их между участниками по сетке весов.
//
// Членский взнос участка зачисляется на общий кошелёк первого числа по итогу
// месяца: из обеспечительной части паевых взносов участку достаются его
// расходы. Часть кошелька держит резерв плановых расходов, остальное
// председатель распределяет вручную — доля каждого участника считается по
// его весу.
//
// Сценарий идёт в сюите marketplace-keu на стенде со сжатым временем: фаза
// `mktkeu:01-common` проводит заказ и дожидается итога месяца. Распределяется
// половина доступного.
//
// Фикстура: chairkrg / Иванов Пётр Сергеевич — председатель Красногорск.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { closeFrameDialog, openMarketPage, waitFrameText } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

export const meta = {
  title: 'Стол ПВЗ — экономика участка: взносы и распределение',
  docPath: 'new/marketplace/operator/economy.md',
  assetsDir: 'assets/new/marketplace/operator/economy',
  role: 'user',
  mode: 'docs',
  fixture: 'chairkrg',
  // Второй участник распределения нужен, чтобы доли были не «100% одному»:
  // сетка со единственным участником не проверяет пропорцию вовсе. Аккаунт
  // trustedkrg создаётся раньше фаз подготовки, и только тогда
  // `branch::addtrusted` в фазе 02-branches проходит — без фикстуры она
  // падала с «Аккаунт не найден», и доверенных на участке не было совсем.
  fixtures: ['chairkrg', 'trustedkrg'],
  feature: 'marketplace.economy',
  cases: ['mkt.eco.ui.01', 'mkt.eco.ui.02'],
  // Сюита marketplace-keu: стенд засеян и живёт на сжатом времени. Фаза
  // проводит заказ до выдачи и дожидается итога месяца участка — членский
  // взнос участка зачисляется на общий кошелёк первого числа (99D-23).
  prepare: ['mktkeu:01-common'],
};

/** «1 234,56 ₽» / «1 234.56 RUB» → 1234.56. Пробелы бывают неразрывными. */
const parseMoney = (text) =>
  Number.parseFloat(
    String(text)
      .replace(/[^\d,.-]/g, '')
      .replace(/\s/g, '')
      .replace(',', '.')
  );

/** Баланс карточки кошелька по её заголовку. */
async function walletBalance(frame, title) {
  const card = frame.locator('.wallet').filter({ hasText: title }).first();
  await card.waitFor({ state: 'visible', timeout: 20000 });
  return parseMoney(await card.locator('.wallet__metric-val').first().innerText());
}

/** Значение колонки «На кошельке» строки участника распределения. */
async function personalInRow(frame, username) {
  const row = frame.locator('tbody tr').filter({ hasText: username }).first();
  if ((await row.count()) === 0) return null;
  return parseMoney(await row.locator('td').nth(3).innerText());
}

export default async ({ page, shot, expect }) => {
  await loginAs(page, loadFixture('chairkrg'));
  await pickBranchIfAsked(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/economy`,
    'Кошелёк участка',
    { timeout: 60000 },
  );
  // Страница открывается не на кошельке: карточка «Общий кошелёк участка»
  // живёт во вкладке «Кошелёк участка».
  await frame.locator('text=Кошелёк участка').first().click();
  await waitFrameText(frame, 'Общий кошелёк участка', 60000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  const commonBefore = await walletBalance(frame, 'Общий кошелёк участка');

  await shot(
    page,
    '01-branch-wallet',
    'Кошелёк участка: членский взнос участка зачисляется первого числа по итогу месяца. Ниже — движения по кошельку.',
    {
      expect: async (p) => {
        // Итог месяца к этому моменту рассчитан — членский взнос участка обязан
        // быть на кошельке. Ноль означал бы, что взнос участку не зачислен.
        expect(commonBefore).toBeGreaterThan(0);
        await expect(frame.locator('text=Движения по кошельку').first()).toBeVisible({ timeout: 15000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  // ── Сетка распределения ──────────────────────────────────────────────────
  await frame.getByText('Распределение', { exact: true }).first().click();
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  // Пока веса не заданы, распределять нечего и некому — форма добавления
  // участника видна, кнопка «Распределить» заблокирована. Наполняем сетку
  // разными весами: одинаковые не показали бы, что доля считается пропорцией,
  // а не «поровну на всех».
  for (const weight of ['3', '1']) {
    const select = frame.locator('.economy__add-select').first();
    if ((await select.count()) === 0) break;
    await select.click();
    await page.waitForTimeout(800);
    const option = frame.locator('.q-menu .q-item').first();
    if ((await option.count()) === 0) {
      await closeFrameDialog(page, frame);
      break;
    }
    await option.click();
    await page.waitForTimeout(500);
    const weightInput = frame.locator('.economy__add-weight .amount-input__native').first();
    await weightInput.click();
    await weightInput.fill(weight);
    await weightInput.blur();
    await page.waitForTimeout(400);
    await frame.locator('button:has-text("Добавить в распределение")').first().click();
    await page.waitForTimeout(6000);
    await cleanViteOverlays(page);
  }

  const shares = await frame.locator('tbody tr').count();
  // Доли по строкам — колонка «Доля» третья.
  const sharePercents = await frame
    .locator('tbody tr td:nth-child(3)')
    .allInnerTexts()
    .then((cells) => cells.map(parseMoney).filter((n) => Number.isFinite(n)));

  // ── Вкладка «Плановые расходы»: план + служебная записка ──
  await frame.locator('.q-tab:has-text("Плановые расходы"), [role="tab"]:has-text("Плановые расходы"), button:has-text("Плановые расходы")').first().click();
  await page.waitForTimeout(1500);
  await shot(
    page,
    '01b-expense-plans',
    'Вкладка «Плановые расходы»: сюда заносятся известные траты участка — электроэнергия, аренда, хозяйственные нужды — разовые, ежемесячные или квартальные. Членские взносы в первую очередь резервируются под этот план: распределить между операторами можно только свободный остаток сверх него.',
  );

  const addPlanBtn = frame.locator('button:has-text("Добавить")').first();
  if (await addPlanBtn.count()) {
    await addPlanBtn.click();
    await page.waitForTimeout(1000);
    if (await frame.locator('.q-dialog').count()) {
      await shot(
        page,
        '01c-add-plan-dialog',
        'Добавление плановой траты: назначение, сумма и периодичность. Оплата пойдёт через служебную записку: председатель участка подаёт её нажатием кнопки, совет утверждает, кассир оплачивает по реквизитам и прикладывает подтверждающий документ.',
      );
      await closeFrameDialog(page, frame);
      await page.waitForTimeout(600);
    }
  }

  // ── Вкладка «Мои средства»: персональный кошелёк оператора ──
  await frame.locator('.q-tab:has-text("Мои средства"), [role="tab"]:has-text("Мои средства"), button:has-text("Мои средства")').first().click();
  await page.waitForTimeout(1500);
  await shot(
    page,
    '05b-personal-funds',
    'Вкладка «Мои средства»: персональный кошелёк оператора с распределёнными средствами. «Получить» делит сумму на два пути: перевод в кошелёк Стола заказов — тратить на собственные заказы внутри системы — либо материальная помощь: заявление направляется в совет, после решения кассир выплачивает на реквизиты за вычетом НДФЛ 13% (кооператив — налоговый агент).',
  );

  // Возврат на вкладку распределения для прежних кадров.
  await frame.locator('.q-tab:has-text("Распределение"), [role="tab"]:has-text("Распределение"), button:has-text("Распределение")').first().click();
  await page.waitForTimeout(1500);

  await shot(
    page,
    '02-distribution-grid',
    'Сетка распределения: у каждого участника свой вес, доля считается как вес к сумме весов. Рядом видно, сколько уже лежит на его персональном кошельке.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Сетка обязана быть непустой: без неё распределение недоступно.
        expect(shares).toBeGreaterThan(0);
        await expect(frame.locator('text=На кошельке').first()).toBeVisible({ timeout: 15000 });
        // Доли обязаны складываться в целое: если сумма не сходится к 100%,
        // часть взносов при распределении повиснет ничьей.
        const sum = sharePercents.reduce((a, b) => a + b, 0);
        expect(Math.abs(sum - 100)).toBeLessThan(0.5);
      },
    },
  );

  // ── Распределение ────────────────────────────────────────────────────────
  const firstUser = (await frame.locator('tbody tr td').first().innerText()).trim();
  const personalBefore = (await personalInRow(frame, firstUser)) ?? 0;

  await frame.locator('button:has-text("Распределить")').first().click();
  await waitFrameText(frame, 'Распределить из общего кошелька', 20000);
  await page.waitForTimeout(1000);

  // Распределяем половину доступного: остаток нужен возврату (он снимает
  // членский взнос обратно из того же пула) и плановым расходам.
  const dialog = frame.locator('[id^="q-portal--dialog--"]').filter({ hasText: 'Распределить из общего кошелька' }).first();
  // Поле суммы форматирует значение при вводе, поэтому целимся в нативный
  // input виджета, а не в первый попавшийся в диалоге.
  const amountInput = dialog.locator('.amount-input__native').first();
  const half = Math.max(1, Math.floor(commonBefore / 2));
  await amountInput.click();
  await amountInput.fill(String(half));
  await amountInput.blur();
  await page.waitForTimeout(600);
  await cleanViteOverlays(page);

  await shot(
    page,
    '03-distribute-dialog',
    'Диалог распределения: сумма разойдётся по весам участников. Резерв плановых расходов остаётся в общем кошельке — распределить его нельзя.',
    { preserveNotifications: true },
  );

  await dialog.locator('button:has-text("Распределить")').last().click();
  await page.waitForTimeout(10000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await cleanViteOverlays(page);

  const personalAfter = (await personalInRow(frame, firstUser)) ?? 0;

  await shot(
    page,
    '04-distributed',
    'После распределения: сумма переведена с общего кошелька на персональные кошельки участников по их долям. Дальше каждый распоряжается своей долей сам — переводом в Стол заказов или материальной помощью.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Деньги обязаны появиться у участника: распределение без движения по
        // персональному кошельку означало бы, что взносы растворились.
        expect(personalAfter).toBeGreaterThan(personalBefore);
      },
    },
  );

  await frame.getByText('Кошелёк участка', { exact: true }).first().click();
  await page.waitForTimeout(3000);
  await cleanViteOverlays(page);

  const commonAfter = await walletBalance(frame, 'Общий кошелёк участка');

  await shot(
    page,
    '05-wallet-after',
    'Общий кошелёк участка после распределения: остаток уменьшился ровно на распределённую сумму, а само распределение видно отдельной строкой в движениях.',
    {
      preserveNotifications: true,
      expect: async () => {
        expect(commonAfter).toBeLessThan(commonBefore);
      },
    },
  );
};
