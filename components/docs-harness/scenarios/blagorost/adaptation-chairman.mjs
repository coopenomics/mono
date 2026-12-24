// Сценарий: «Адаптация (председатель)» — мастер настройки Благороста.
//
// На свежей цепочке, до принятия документов программ, председатель видит
// мастер адаптации: шаги параметров положений ГЕНЕРАТОР и БЛАГОРОСТ и группы
// документов совета. Снимаем первый экран мастера.
//
// prepare:
//   capital:01-programs        — программы УХД (id=3) и Благорост (id=4).
//   capital:02-reset-onboarding — обнуляет флаги адаптации, чтобы мастер был открыт.
import { loginAsChairman } from '../../lib/harness.mjs';

export const meta = {
  mode: 'docs',
  title: 'Адаптация Благороста (председатель)',
  docPath: 'new/blagorost/adaptation-chairman.md',
  assetsDir: 'assets/new/blagorost/adaptation-chairman',
  role: 'chairman',
  fixture: 'ant',
  prepare: ['capital:01-programs', 'capital:02-reset-onboarding'],
};

export default async ({ page, context, shot, env }) => {
  await loginAsChairman(page, context);
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/projects`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Параметры «ГЕНЕРАТОР»', { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
  });
  await page.waitForTimeout(1000);
  await shot(
    page,
    '01-overview',
    'Мастер адаптации Благороста у председателя: шаги параметров положений «ГЕНЕРАТОР» и «БЛАГОРОСТ», затем группы документов совета. В превью документа поля заполняются прямо в тексте положения.',
  );
};
