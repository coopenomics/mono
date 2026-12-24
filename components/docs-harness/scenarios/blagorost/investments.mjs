// Сценарий: «Инвестирование» — паевые взносы в Благорост.
//
// Подготовка стенда (фаза 08-investments) делает программно:
//   - capital::openproject — компонент готов принимать инвестиции
//   - wallet::createdeposit + gateway::completeincome — пополняет кошельки petrov + ekaterina
//   - capital::createinvest — ivanpetrov вносит 15 000 ₽ в компонент «MVP v1»
//   - capital::createpinv  — ekaterina вносит 10 000 ₽ в программу «Благорост»
//
// Текущий интерфейс app-capital:
//   - карточка компонента «MVP v1» — статус «Активен», установлен план;
//   - вкладка «План» — строка «Привлекаемые инвестиции» с фактической суммой;
//   - «Мои взносы» — кнопка «Внести деньгами» в шапке открывает диалог
//     паевого взноса в программу «Благорост».
// Отдельной кнопки «Инвестировать» в карточке компонента и переключателя
// «Принимает инвестиции» в этом билде app-capital нет — зафиксировано в отчёте.

import { createHash } from 'node:crypto';
import { loginAsChairman, loginAs, SHOT_SCALE } from '../../lib/harness.mjs';
import { loadFixture, settleAfterLogin } from '../../lib/edu.mjs';
import { annotate } from '../../lib/annotate.mjs';

export const meta = {
  title: 'Инвестирование — в компонент и в программу',
  docPath: 'new/blagorost/investments.md',
  assetsDir: 'assets/new/blagorost/investments',
  role: 'chairman',
  fixture: 'ant',
  fixtures: ['ivanpetrov', 'ekaterina'],
  prepare: [
    'capital:01-programs',
    'capital:02-extension-config',
    'capital:04-contributor',
    'capital:05-additional-contributors',
    'capital:06-create-project-koshelek',
    'capital:07-master-and-plan',
    'capital:08-investments',
  ],
};

const COMPONENT_HASH = createHash('sha256').update('blago:project:49').digest('hex');
const COMPONENT_TITLE = 'MVP v1';

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

async function highlightBox(shotEntry, box, opts = {}) {
  if (!box || !shotEntry?.path) return;
  const pad = (opts.padding ?? 6) * SHOT_SCALE;
  const x = box.x * SHOT_SCALE - pad;
  const y = box.y * SHOT_SCALE - pad;
  const w = box.width * SHOT_SCALE + pad * 2;
  const h = box.height * SHOT_SCALE + pad * 2;
  await annotate({
    input: shotEntry.path,
    output: shotEntry.path,
    annotations: [
      { type: 'rect', at: [x, y, w, h], color: opts.color ?? '#e74c3c', width: opts.width ?? 4, radius: opts.radius ?? 10 },
    ],
  });
}

export default async ({ page, context, shot, env }) => {
  await loginAsChairman(page, context);

  // --- Кадр 1. Карточка компонента «MVP v1» в статусе «Активен» ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/components/${COMPONENT_HASH}/description`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(`text=${COMPONENT_TITLE}`, { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await clearNotifications(page);

  await shot(
    page,
    '01-component-active',
    'Карточка компонента «MVP v1»: статус «Активен», мастер назначен, план установлен — компонент может принимать паевые взносы. В текущем интерфейсе отдельного переключателя «Принимает инвестиции» нет.',
  );

  // --- Кадр 2. Вкладка «План» компонента с привлечённой инвестицией ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/components/${COMPONENT_HASH}/planning`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Привлекаемые инвестиции', { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await clearNotifications(page);
  const planShot = await shot(
    page,
    '02-component-plan-with-investments',
    'Вкладка «План» компонента «MVP v1»: строка «Привлекаемые инвестиции» — в колонке «Факт» 15 000 ₽, сумма прямого взноса пайщика-инвестора в компонент.',
  );
  const investRow = page.locator('tr:has-text("Привлекаемые инвестиции")').last();
  const investBox = await investRow.boundingBox().catch(() => null);
  await highlightBox(planShot, investBox, { padding: 4 });

  // --- Кадр 3. «Мои взносы» пайщика-инвестора (ekaterina) ---
  const ekaCtx = await context.browser().newContext({ viewport: { width: 1120, height: 800 }, deviceScaleFactor: SHOT_SCALE });
  const ekaPage = await ekaCtx.newPage();
  try {
    await loginAs(ekaPage, loadFixture('ekaterina'));
    await settleAfterLogin(ekaPage);
    await ekaPage.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital/contributions`, { waitUntil: 'domcontentloaded' });
    await ekaPage.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await ekaPage.waitForTimeout(2500);
    await clearNotifications(ekaPage);

    // Диагностический кадр до ожидания кнопки: если страница не открылась, он попадёт в артефакт.
    await shot(
      ekaPage,
      '03-contributions-page',
      'Страница «Мои взносы» у пайщика: лента паевых взносов, а в шапке — кнопка «Внести деньгами» для взноса в программу «Благорост».',
    );

    // В шапке есть скрытый мобильный дубль кнопки: нажимаем видимый экземпляр
    // из DOM (доступное имя задаёт aria-label, а не текст кнопки).
    const investBtns = ekaPage.locator('button:has-text("Внести деньгами")');
    await investBtns.first().waitFor({ state: 'attached', timeout: 20000 });
    const clickedInvest = await investBtns.evaluateAll((buttons) => {
      const visible = buttons.find((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (!visible) return false;
      visible.click();
      return true;
    });
    if (!clickedInvest) throw new Error('видимая кнопка «Внести деньгами» не найдена');
    const investDialog = ekaPage.locator('div.q-dialog:visible').last();
    await investDialog.waitFor({ state: 'visible', timeout: 15000 });
    await investDialog.locator('text=Паевой взнос деньгами').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const amountInput = investDialog.locator('input').first();
    await amountInput.fill('10000');
    await ekaPage.waitForTimeout(600);
    await clearNotifications(ekaPage);

    await shot(
      ekaPage,
      '04-program-invest-dialog',
      'Диалог «Паевой взнос деньгами»: поле «Сумма» с введёнными 10 000 ₽ и кнопка «Внести деньгами». Взнос уходит в программу «Благорост» — общий пул, который совет распределяет между компонентами.',
    );
  } finally {
    await ekaCtx.close();
  }
};
