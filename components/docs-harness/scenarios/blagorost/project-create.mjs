// Сценарий: «Создание проекта и компонента» на новом столе Благороста.
//
// Председатель ant в Мастерской создаёт проект «Кошелёк пайщика» кнопкой
// «Проект» в шапке, открывает его карточку и добавляет компонент «MVP v1».
import { loginAsChairman } from '../../lib/harness.mjs';

export const meta = {
  mode: 'docs',
  title: 'Создание проекта и компонента в Благоросте',
  docPath: 'new/blagorost/project-create.md',
  assetsDir: 'assets/new/blagorost/project-create',
  role: 'chairman',
  fixture: 'ant',
  fixtures: ['ivanpetrov', 'ekaterina'],
  prepare: [
    'capital:01-programs',
    'capital:02-extension-config',
    'capital:04-contributor',
    'capital:05-additional-contributors',
  ],
};

const PROJECT_TITLE = 'Кошелёк пайщика';
const PROJECT_DESCRIPTION = 'Контракт лицевых счетов и интеграция «Кнопка Благорост» в сторонние приложения. Учёт членских взносов и аналитика по кошелькам пайщиков.';
const COMPONENT_TITLE = 'MVP v1';
const COMPONENT_DESCRIPTION = 'Минимальный продукт: контракт лицевых счетов, базовое API учёта членских взносов, виджет «Кнопка Благорост» для интеграции в сторонние приложения.';

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification, .q-notifications__list > *').forEach((n) => n.remove());
  });
}

export default async ({ page, context, shot, env }) => {
  await loginAsChairman(page, context);

  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/projects`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await clearNotifications(page);

  // Кнопка «Проект» — главное действие шапки стола (рисуется столом по мосту).
  const createProject = page.host.getByRole('button', { name: 'Проект', exact: true }).first();
  await createProject.waitFor({ state: 'visible', timeout: 30_000 });

  await shot(
    page,
    '01-projects-list',
    'Мастерская Благороста: список проектов кооператива. Главное действие «Проект» — в шапке страницы, рядом фильтры и сортировка.',
  );

  await createProject.click();
  await page.waitForSelector('text=Создать проект', { timeout: 15_000 });
  await page.waitForTimeout(500);
  const projectDialog = page.locator('div.q-dialog:visible').last();
  await projectDialog.locator('.linear-create__title').fill(PROJECT_TITLE);
  await projectDialog.locator('.linear-create__desc').fill(PROJECT_DESCRIPTION);
  await page.waitForTimeout(400);

  await shot(
    page,
    '02-create-project-dialog',
    'Форма создания проекта: название «Кошелёк пайщика» и описание. Кнопка «Создать» заводит проект кооператива.',
  );

  await projectDialog.locator('button:has-text("Создать")').last().click();
  await page.waitForFunction(
    () => !Array.from(document.querySelectorAll('.q-dialog')).some((d) => d.textContent?.includes('Создать проект') && getComputedStyle(d).display !== 'none'),
    { timeout: 30_000 },
  ).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForSelector(`text=${PROJECT_TITLE}`, { timeout: 60_000 });
  await clearNotifications(page);
  await page.waitForTimeout(800);

  await shot(
    page,
    '03-project-created',
    'Проект «Кошелёк пайщика» появился в Мастерской в статусе «Ожидает». Из списка открывается его карточка.',
  );

  await page.getByText(PROJECT_TITLE, { exact: true }).first().click();
  await page.waitForURL(/\/capital(?:-tracker)?\/projects\//, { timeout: 20_000 }).catch(() => {});
  await page.waitForSelector('text=Компоненты', { timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await clearNotifications(page);
  await page.waitForTimeout(800);

  await shot(
    page,
    '04-project-page',
    'Карточка проекта «Кошелёк пайщика»: вкладки «Описание / Артефакты / Компоненты / План / Участники», описание и лента активности.',
  );

  await page.locator('.tab', { hasText: 'Компоненты' }).first().click();
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForSelector('.list-surface', { timeout: 15_000 });
  await page.waitForTimeout(500);
  const addComponent = page.locator('[aria-label="Создать компонент"], [aria-label="Добавить компонент"], .list-add-inline, .list-add-row').first();
  await addComponent.waitFor({ state: 'visible', timeout: 15_000 });
  await addComponent.click();
  await page.waitForSelector('text=Создать компонент', { timeout: 15_000 });
  await page.waitForTimeout(400);
  const componentDialog = page.locator('div.q-dialog:visible').last();
  await componentDialog.locator('.linear-create__title').fill(COMPONENT_TITLE);
  await componentDialog.locator('.linear-create__desc').fill(COMPONENT_DESCRIPTION);
  await page.waitForTimeout(400);

  await shot(
    page,
    '05-create-component-dialog',
    'Форма создания компонента внутри проекта: название «MVP v1» и описание результата, который должен быть получен.',
  );

  await componentDialog.locator('button:has-text("Создать")').last().click();
  await page.waitForFunction(
    () => !Array.from(document.querySelectorAll('.q-dialog')).some((d) => d.textContent?.includes('Создать компонент') && getComputedStyle(d).display !== 'none'),
    { timeout: 30_000 },
  ).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForSelector(`text=${COMPONENT_TITLE}`, { timeout: 60_000 });
  await clearNotifications(page);
  await page.waitForTimeout(800);

  await shot(
    page,
    '06-component-created',
    'Компонент «MVP v1» появился в списке компонентов проекта. Строка раскрывается в задачи и артефакты компонента.',
  );
};
