// Сценарий: «Моё время» — диалог фиксации коммита.
//
// Логин ivanpetrov → /capital/tracker → разворачивает проект «MVP v1»,
// нажимает кнопку «Коммит» → открывается диалог со звёздочками-отзывом и
// полем «Отзыв» — это и есть главный кадр для прозы.
//
// prepare:
//   capital:01-programs / 02-extension-config / 04-contributor / 05-additional-contributors /
//   06-create-project-koshelek / 07-master-and-plan / 09-tasks
//
// Фаза 09 создаёт задачи в DONE для ivanpetrov с estimate=8 ч — после неё
// available_hours проекта «MVP v1» = 8 ч, кнопка «Коммит» активна.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginAs, dismissOnboardingDialogs } from '../../lib/harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../state/participants/ivanpetrov.json'), 'utf8'),
);

export const meta = {
  title: 'Моё время: фиксация коммита',
  docPath: 'new/blagorost/commits.md',
  assetsDir: 'assets/new/blagorost/commits',
  role: 'participant',
  fixture: FIXTURE.username,
  prepare: [
    'capital:01-programs',
    'capital:02-extension-config',
    'capital:04-contributor',
    'capital:05-additional-contributors',
    'capital:06-create-project-koshelek',
    'capital:07-master-and-plan',
    'capital:07b-clearance-all',
    'capital:08-investments', // запускает компонент в работу — иначе часы по DONE-задачам остаются «в работе»
    'capital:09-tasks',
  ],
};

export default async ({ page, shot, env }) => {
  // --- Логин пайщика ---
  await loginAs(page, FIXTURE);
  await dismissOnboardingDialogs(page);

  // --- Открываем «Моё время» ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/tracker`, { waitUntil: 'domcontentloaded' });

  // Ждём пока проект «MVP v1» появится в списке (с available_hours).
  await page.waitForSelector('text=MVP v1', { timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  // Чистим тосты онбординга — они уезжают в правый верхний угол.
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
  await page.waitForTimeout(500);

  // --- Кадр 1: общий вид «Моё время» ---
  // Свёрнутый проект «MVP v1» с тремя счётчиками часов и активной кнопкой «Коммит».
  // Не разворачиваем его и не кликаем по строке — иначе click попадает на саму
  // кнопку «Коммит» (она внутри tr), и диалог открывается преждевременно.
  await shot(
    page,
    '01-tracker',
    'Страница «Моё время»: сверху карточки «Доступно», «В ожидании» и «Подтверждено», ниже строка компонента «MVP v1» — 30 ч доступных по выполненным задачам и 4 ч в работе, справа кнопка «Коммит».',
  );

  // --- Кадр 2: диалог фиксации коммита ---
  const commitBtn = page.locator('button', { hasText: 'Коммит' }).first();
  await commitBtn.click();

  // Ждём пока модалка раскроется — заголовок «Зафиксировать взнос».
  await page.waitForSelector('text=Зафиксировать взнос', { timeout: 15000 });
  const commitDialog = page.locator('div.q-dialog:visible').last();
  await commitDialog.locator('.linear-commit__desc').fill(
    'Каркас кошелька готов: навигация, маршруты и экран кошелька собраны на Vue и Quasar, переходы между разделами работают.',
  );
  await commitDialog.locator('.linear-commit__star').nth(4).click();
  await page.waitForTimeout(700);

  await shot(
    page,
    '02-commit-dialog',
    'Диалог «Зафиксировать взнос»: слева компонент «MVP v1» и ставка 1 500 ₽/ч, справа 30 ч и сумма 45 000 ₽; ниже поле отзыва и шкала «Оценка» (5 из 5). Отзыв и оценку видит только мастер компонента.',
  );
};
