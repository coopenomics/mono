// Сценарий: реестр документов кооператива, документ и шаблоны документов с
// редакциями и утверждением советом.

import { env, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'soviet.documents',
  title: 'Реестр документов',
  docPath: 'new/council/documents.md',
  assetsDir: 'assets/new/council/documents',
  role: 'chairman',
  prepare: ['soviet:01-template'],
};

const SOVIET = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/soviet/${p}`;

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);
  await openPage(page, SOVIET('documents'), 'Документы');
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await shot(page, '01-registry', 'Реестр документов кооператива: заявления, решения, протоколы и акты с датой, подписантами и пакетом процесса.');

  const titled = page.locator('.document-row').filter({ hasText: /Утверждение редакции|Служебная записка|Согласие/ }).first();
  const first = (await titled.isVisible().catch(() => false)) ? titled : page.locator('.document-row').first();
  await expect(first, 'реестр документов пуст').toBeVisible({ timeout: 30000 });
  await first.click();
  await page.waitForTimeout(2000);
  await shot(page, '02-document', 'Документ целиком: текст, подписи с ключами и временем, связанные документы процесса.');

  await openPage(page, SOVIET('documents/templates'), 'Шаблоны');
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await shot(page, '03-templates', 'Шаблоны документов кооператива: документ, редакция и состояние; у неутверждённых есть галочка выбора, в шапке — «Утвердить все», у группы — «Выбрать все». Новую редакцию совет утверждает, до решения кооператив работает по прежней.');

  // Строка таблицы открывает бланк редакции в окне предпросмотра.
  const firstRow = page.locator('table.base-table tbody tr').first();
  await expect(firstRow, 'в таблице шаблонов нет строк').toBeVisible({ timeout: 30000 });
  await firstRow.click();
  await page.waitForSelector('.document-templates__viewer-doc', { timeout: 30000 });
  await page.waitForTimeout(1200);
  await shot(page, '04-template-text', 'Бланк шаблона открывается нажатием на строку: текст редакции с пустыми местами вместо данных пайщика и протокола.');
  await page.keyboard.press('Escape');
  await page.locator('.document-templates__viewer-doc').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);

  // У формы заявления на возврат паевого взноса (900) вышла новая редакция:
  // строка с галочкой выбора и состоянием «Новая редакция».
  const pendingRow = page
    .locator('table.base-table tbody tr')
    .filter({ hasText: /возврат паевого взноса денежными средствами/i })
    .first();
  await expect(pendingRow, 'не найден шаблон заявления на возврат паевого взноса').toBeVisible({ timeout: 30000 });
  await pendingRow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await shot(page, '05-new-edition', 'У шаблона вышла новая редакция оператора: в строке видны редакции, состояние и галочка выбора для вынесения на совет.');

  // Выносим редакцию на совет: галочка строки → «Утвердить выбранные» → подтверждение.
  const checkbox = pendingRow.locator('.document-templates__check').first();
  await expect(checkbox, 'у неутверждённого шаблона нет галочки выбора').toBeVisible({ timeout: 15000 });
  await checkbox.click();
  const proposeSelected = page
    .locator('#header-actions-host button')
    .filter({ hasText: /Утвердить выбранные/ })
    .first();
  await expect(proposeSelected, 'нет кнопки «Утвердить выбранные»').toBeVisible({ timeout: 15000 });
  await proposeSelected.click();
  const confirm = page.locator('.q-dialog button:has-text("Вынести на совет")').last();
  await expect(confirm, 'нет подтверждения «Вынести на совет»').toBeVisible({ timeout: 15000 });
  await confirm.click();
  const toAgenda = pendingRow.locator('button:has-text("К повестке")').first();
  await expect(toAgenda, 'шаблон не перешёл в состояние «В повестке»').toBeVisible({ timeout: 90000 });
  await pendingRow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await shot(page, '06-proposed', 'Новая редакция вынесена на совет: состояние «В повестке», кнопка «К повестке» ведёт к вопросу.');
};
