// Сценарий: «Адаптация: подключение пайщика к Благоросту».
//
// Пайщик без записи Contributor при заходе в Благорост видит экран
// «Подключение к «Благоросту»»: пакет из четырёх документов и подпись одной
// кнопкой. Снимаем первый документ пакета и переход ко второму.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginAs } from '../../lib/harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function loadFixture(username) {
  return JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../state/participants/${username}.json`), 'utf8'),
  );
}

export const meta = {
  mode: 'docs',
  title: 'Адаптация: подключение пайщика к Благоросту',
  docPath: 'new/blagorost/adaptation.md',
  assetsDir: 'assets/new/blagorost/adaptation',
  role: 'participant',
  fixture: 'newadapter',
  fixtures: ['newadapter'],
  prepare: ['capital:01-programs', 'capital:02-extension-config'],
};

export default async ({ page, shot, env }) => {
  const newadapter = loadFixture('newadapter');
  await loginAs(page, newadapter);

  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital/registration`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Подключение к «Благоросту»', { timeout: 60_000 });
  await page.waitForSelector('text=Документы в пакете', { timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
  });
  await page.waitForTimeout(1000);

  await shot(
    page,
    '01-documents',
    'Экран «Подключение к «Благоросту»»: слева пакет документов (договор участия, соглашение о хранении, соглашение Благорост, оферта Генератор), справа текст первого документа и кнопка подписания всего пакета.',
  );

  await page.locator('button:has-text("Далее")').first().click();
  await page.waitForSelector('text=Документ 2 из 4', { timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
  });
  await shot(
    page,
    '02-next-document',
    'Второй документ пакета: документы листаются кнопками «Назад» и «Далее», просмотренные отмечены галочкой в списке слева. Подпись ставится одна на весь пакет.',
  );
};
