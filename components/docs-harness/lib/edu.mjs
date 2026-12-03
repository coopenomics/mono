// Общее для сценариев «Образования» (scenarios/edubridge/**).
//
// Маршруты столов берутся из desktop/extensions/edubridge/install.ts:
//   стол администратора — /:coopname/edubridge/…
//   стол ученика        — /:coopname/edubridge-member/…
//   стол преподавателя  — /:coopname/edubridge-teacher/…
// Состав стенда (имена, названия курса) — components/api-tests/src/seed/edubridge/index.ts.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, cleanViteOverlays, dismissOnboardingDialogs, pickBranchIfAsked } from './harness.mjs';

const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EDU = {
  admin: (p) => `${env.APP_PREFIX}/${env.COOPNAME}/edubridge/${p}`,
  member: (p) => `${env.APP_PREFIX}/${env.COOPNAME}/edubridge-member/${p}`,
  teacher: (p) => `${env.APP_PREFIX}/${env.COOPNAME}/edubridge-teacher/${p}`,
  // Те же значения, что в засеве: сценарии ищут курс и людей по ним.
  COURSE_TITLE: 'Подготовка к ОГЭ по математике',
  SECTION_TITLE: 'Математика',
  TEACHER: 'orlova',
  PARENT: 'gromova',
  LEARNER_NAME: 'Громов Артём Николаевич',
};

export function loadFixture(username) {
  return JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, 'state/participants', `${username}.json`), 'utf8'));
}

/** Переход на страницу стола и ожидание её заголовка либо текста. */
export async function openPage(page, url, waitText, { timeout = 60000 } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (waitText) await page.waitForSelector(`text=${waitText}`, { timeout });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  await dismissOnboardingDialogs(page);
  await cleanViteOverlays(page);
}

/**
 * Страница приложения каталога: стол рисует её в изолированной рамке
 * (widgets/IsolatedAppFrame, iframe.isolated-frame__view или __doc), поэтому
 * текст ожидания ищется внутри рамки. Возвращает frameLocator рамки — по нему
 * сценарий находит строки и кнопки приложения.
 */
export async function openAppPage(page, url, waitText, { timeout = 90000 } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissOnboardingDialogs(page);
  const frame = page.frameLocator('iframe.isolated-frame__view, iframe.isolated-frame__doc').first();
  await frame.locator('body *').first().waitFor({ timeout });
  if (waitText) await frame.locator(`text=${waitText}`).first().waitFor({ timeout });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  await cleanViteOverlays(page);
  return frame;
}

/** Адрес страницы приложения каталога в разделе «Приложения»: описание, установка, настройки. */
export function appCatalogUrl(env, packageId, tail = '') {
  return `${env.APP_PREFIX}/${env.COOPNAME}/apps/app/${encodeURIComponent(packageId)}${tail ? `/${tail}` : ''}`;
}

/** После входа: диалог выбора участка и каскад соглашений платформы — не наши экраны. */
export async function settleAfterLogin(page) {
  await pickBranchIfAsked(page);
  await dismissOnboardingDialogs(page);
}

/**
 * Поле формы по подписи (BaseInput): label → input/textarea внутри. Пустое
 * поле Quasar держит подпись плавающей, и текст подписи может не попасть в
 * <label> — тогда ищем по placeholder.
 */
export function field(page, label, kind = 'input') {
  // has-text ищет подстроку без учёта регистра: «Код пропуска» совпадает с
  // выбранным пунктом селекта «Очно (код пропуска)». Селект держит readonly
  // input — исключаем его, текстовые поля остаются.
  return page.locator(`label:has-text("${label}")`).locator(`${kind}:not([readonly])`).first()
    .or(page.locator(`${kind}[placeholder*="${label}"]`).first());
}

export async function fill(page, label, value, kind = 'input') {
  const f = field(page, label, kind);
  await f.click();
  await f.fill(String(value));
  await page.waitForTimeout(150);
}

/** Выбор значения в BaseSelect по подписи поля и тексту пункта. */
export async function pick(page, label, optionText) {
  await page.locator(`label:has-text("${label}")`).first().click();
  const option = page.locator(`.q-menu .q-item:has-text("${optionText}")`).first();
  await option.waitFor({ state: 'visible', timeout: 15000 });
  await option.click();
  await page.waitForTimeout(300);
}

/**
 * Шаг документа в шлюзе стола (EduGateDocumentStep): документ прочитан —
 * галочка согласия — кнопка подписи. Подпись идёт ключом пайщика из сессии.
 */
export async function signGateStep(page, buttonText = 'Подписать', { timeout = 90000 } = {}) {
  const agree = page.locator('.q-checkbox').last();
  await agree.waitFor({ state: 'visible', timeout: 60000 });
  await agree.click();
  // Промежуточный шаг подписывает «Подписать и продолжить», последний — «Подписать оферту»/«Подписать договор».
  const btn = page.locator('button').filter({ hasText: buttonText }).last();
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  // Шаг исчезает после подписи: кнопка либо пропадает, либо открывается следующий шаг.
  await btn.waitFor({ state: 'hidden', timeout }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

/** Строка реестра (BaseTable) по тексту. */
export function row(page, text) {
  return page.locator('tbody tr').filter({ hasText: text }).first();
}

export async function closeDialog(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
}

/** Кнопка «Далее» пошаговой формы. */
export async function next(page) {
  await page.locator('button:has-text("Далее")').last().click();
  await page.waitForTimeout(700);
}

/** Прокрутка содержимого вниз колесом: страница стола крутится внутри контейнера, window.scrollTo её не двигает. */
export async function scrollDown(page, px = 1200) {
  await page.mouse.move(850, 500);
  await page.mouse.wheel(0, px);
  await page.waitForTimeout(600);
}
