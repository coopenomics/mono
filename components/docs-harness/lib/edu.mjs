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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Страница приложения каталога: стол рисует её в изолированной рамке
 * (widgets/IsolatedAppFrame, iframe.isolated-frame__view или __doc), поэтому
 * текст ожидания ищется внутри видимой рамки (скрытые рамки пула имеют
 * visibility: hidden и отсекаются селектором :visible). Возвращает frameLocator
 * рамки — по нему сценарий находит строки и кнопки приложения.
 */
export async function openAppPage(page, url, waitText, { timeout = 90000 } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissOnboardingDialogs(page);
  const frameSel = 'iframe.isolated-frame__view:visible, iframe.isolated-frame__doc:visible';
  await page.locator(frameSel).first().waitFor({ state: 'visible', timeout });
  const frame = page.frameLocator(frameSel).first();
  await frame.locator('body *').first().waitFor({ timeout });
  if (waitText) await frame.locator(`text=${waitText}`).first().waitFor({ timeout });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  await cleanViteOverlays(page);
  return frame;
}

/** Видимая рамка приложения каталога на уже открытой странице. */
export function activeAppFrame(page) {
  return page.frameLocator('iframe.isolated-frame__view:visible, iframe.isolated-frame__doc:visible').first();
}

/** Ожидание появления текста в странице или рамке. */
export function waitText(scope, text, timeout = 30000) {
  return scope.locator(`text=${text}`).first().waitFor({ state: 'visible', timeout });
}

/** Ожидание исчезновения текста в странице или рамке. */
export function waitHidden(scope, text, timeout = 30000) {
  return scope.locator(`text=${text}`).first().waitFor({ state: 'hidden', timeout }).catch(() => {});
}

/**
 * Подтверждение окон «Подпишите документ» на столе ядра (IsolatedAppFrame),
 * когда приложение каталога подписывает документ ядра (например, смету расходов,
 * заявление на возврат или решение совета) через команду моста `sign`.
 */
export async function confirmDesktopSign(page, { max = 6, firstTimeout = 10000, nextTimeout = 6000 } = {}) {
  let signed = 0;
  for (let i = 0; i < max; i += 1) {
    const dialog = page.locator('.q-dialog:has(.sign-sheet)').last();
    const visible = await dialog.waitFor({ state: 'visible', timeout: i === 0 ? firstTimeout : nextTimeout }).then(() => true).catch(() => false);
    if (!visible) break;
    const btn = dialog.locator('button:has-text("Подписать")').last();
    await btn.waitFor({ state: 'visible', timeout: 15000 });
    await btn.click();
    await dialog.waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
    signed += 1;
    await page.waitForTimeout(600);
  }
  return signed;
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
 * <label> — тогда ищем по placeholder. Работает и на странице, и в рамке.
 */
export function field(scope, label, kind = 'input') {
  // has-text ищет подстроку без учёта регистра: «Код пропуска» совпадает с
  // выбранным пунктом селекта «Очно (код пропуска)». Селект держит readonly
  // input — исключаем его, текстовые поля остаются.
  return scope.locator(`label:has-text("${label}")`).locator(`${kind}:not([readonly])`).first()
    .or(scope.locator(`${kind}[placeholder*="${label}"]`).first());
}

export async function fill(scope, label, value, kind = 'input') {
  const f = field(scope, label, kind);
  await f.click();
  await f.fill(String(value));
  await wait(150);
}

/** Выбор значения в BaseSelect по подписи поля и тексту пункта (страница или рамка). */
export async function pick(scope, label, optionText) {
  await scope.locator(`label:has-text("${label}")`).first().click();
  const option = scope.locator(`.q-menu .q-item:has-text("${optionText}")`).first();
  await option.waitFor({ state: 'visible', timeout: 15000 });
  await option.click();
  await wait(300);
}

/**
 * Шаг документа в шлюзе стола (EduGateDocumentStep): документ прочитан —
 * галочка согласия — кнопка подписи. Подпись идёт ключом пайщика из сессии;
 * если стол показал окно подписи документа, оно подтверждается автоматически.
 */
export async function signGateStep(scope, buttonText = 'Подписать', { timeout = 90000, page = null } = {}) {
  const agree = scope.locator('.q-checkbox').last();
  await agree.waitFor({ state: 'visible', timeout: 60000 });
  await agree.click();
  // Промежуточный шаг подписывает «Подписать и продолжить», последний — «Подписать оферту»/«Подписать договор».
  const btn = scope.locator('button').filter({ hasText: buttonText }).last();
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  if (page) await confirmDesktopSign(page, { max: 2, firstTimeout: 4000, nextTimeout: 2000 });
  // Шаг исчезает после подписи: кнопка либо пропадает, либо открывается следующий шаг.
  await btn.waitFor({ state: 'hidden', timeout }).catch(() => {});
  if (page) await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await wait(1500);
}

/** Строка реестра (BaseTable) по тексту (страница или рамка). */
export function row(scope, text) {
  return scope.locator('tbody tr').filter({ hasText: text }).first();
}

export async function closeDialog(page, frame = null) {
  if (frame) {
    const closeBtn = frame.locator('.q-dialog button[aria-label="Закрыть"], .q-dialog button:has(i:text-is("close"))').last();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
      await page.waitForTimeout(600);
      return;
    }
    await frame.locator('.q-dialog').last().press('Escape').catch(() => {});
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
}

/** Кнопка «Далее» пошаговой формы (страница или рамка). */
export async function next(scope) {
  await scope.locator('button:has-text("Далее")').last().click();
  await wait(700);
}

/** Прокрутка содержимого вниз колесом: страница стола крутится внутри контейнера, window.scrollTo её не двигает. */
export async function scrollDown(page, px = 1200) {
  await page.mouse.move(850, 500);
  await page.mouse.wheel(0, px);
  await page.waitForTimeout(600);
}
