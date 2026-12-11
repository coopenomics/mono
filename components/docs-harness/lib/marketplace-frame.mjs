// Общие помощники рамки Стола заказов (@voskhod/marketplace, 487-46).
//
// Стол заказов работает в изолированной рамке (IsolatedAppFrame):
//   - содержимое страниц, таблицы, формы, диалоги приложения и UniversalScannerHost — внутри `frame`;
//   - шапка страницы (#header-actions-host, кнопка «Сканировать», кнопки действий) — на `page`;
//   - окна подписи документов (.q-dialog:has(.sign-sheet)), онбординг соглашений, паспорт — на `page`;
//   - оверлей подписи на месте (onsite-gate) — отдельная рамка в `.app-overlay iframe.isolated-frame__view:visible`.

import { cleanViteOverlays, dismissOnboardingDialogs } from './harness.mjs';
import { appCatalogUrl, closeDialog, confirmDesktopSign } from './edu.mjs';

export { appCatalogUrl, confirmDesktopSign };

export const FRAME_SEL = 'iframe.isolated-frame__view:visible, iframe.isolated-frame__doc:visible';
export const OVERLAY_FRAME_SEL = '.app-overlay iframe.isolated-frame__view:visible';

/** Видимая рамка приложения Стола заказов на уже открытой странице. */
export function marketFrame(page) {
  return page.frameLocator(FRAME_SEL).first();
}

/** Видимая рамка полноэкранного оверлея (onsite-gate) поверх стола. */
export function overlayFrame(page) {
  return page.frameLocator(OVERLAY_FRAME_SEL).last();
}

/** Кнопка действия приложения в шапке стола (BridgeActionButton в .topbar__actions или Teleport в #header-actions-host). */
export function headerAction(page, text) {
  return page.locator(
    `.topbar__actions button:has-text("${text}"), header button:has-text("${text}"), .q-header button:has-text("${text}"), #header-actions-host button:has-text("${text}")`,
  ).first();
}

/** Ожидание появления текста (строки или RegExp) внутри рамки. */
export function waitFrameText(frame, textOrRegex, timeout = 30000) {
  const loc = textOrRegex instanceof RegExp
    ? frame.getByText(textOrRegex).first()
    : frame.locator(`text=${textOrRegex}`).first();
  return loc.waitFor({ state: 'visible', timeout });
}

/**
 * Ожидание условия по innerText тела рамки — замена
 * `page.waitForFunction(() => document.body.innerText...)`, которое не видит
 * содержимое изолированного iframe.
 */
export async function waitFrameBody(frame, predicate, { timeout = 30000, interval = 400 } = {}) {
  const deadline = Date.now() + timeout;
  let lastText = '';
  while (Date.now() < deadline) {
    lastText = await frame.locator('body').innerText().catch(() => '');
    if (predicate(lastText)) return lastText;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`waitFrameBody: условие не выполнилось за ${timeout} мс. Текст рамки: ${lastText.slice(0, 300)}`);
}

/**
 * Переход на страницу Стола заказов и ожидание отрисовки видимой рамки.
 * Возвращает frameLocator рамки. Заголовки страниц рисует шапка стола ядра
 * (`header, .q-header`), а содержимое — рамка (`frame`), поэтому `waitForText`
 * принимается из любого из них.
 */
export async function openMarketPage(page, url, waitForText = null, { timeout = 90000 } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissOnboardingDialogs(page);
  await page.locator(FRAME_SEL).first().waitFor({ state: 'visible', timeout });
  const frame = marketFrame(page);
  await frame.locator('body *').first().waitFor({ timeout });
  if (waitForText) {
    const inFrame = waitForText instanceof RegExp
      ? frame.getByText(waitForText).first()
      : frame.locator(`text=${waitForText}`).first();
    const inHeader = waitForText instanceof RegExp
      ? page.locator('header, .q-header').getByText(waitForText).first()
      : page.locator('header, .q-header').locator(`text=${waitForText}`).first();
    await Promise.any([
      inFrame.waitFor({ state: 'visible', timeout }),
      inHeader.waitFor({ state: 'visible', timeout }),
    ]).catch(() => {
      throw new Error(`openMarketPage: не дождался текста «${waitForText}» ни в рамке, ни в шапке за ${timeout} мс`);
    });
  }
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  await cleanViteOverlays(page);
  return frame;
}

/** Ждёт открытия оверлея приложения поверх стола (onsite-gate) и возвращает его frameLocator. */
export async function waitOverlayFrame(page, waitForText = null, { timeout = 30000 } = {}) {
  await page.locator(OVERLAY_FRAME_SEL).last().waitFor({ state: 'visible', timeout });
  const frame = overlayFrame(page);
  await frame.locator('body *').first().waitFor({ timeout });
  if (waitForText) await waitFrameText(frame, waitForText, timeout);
  return frame;
}

/**
 * Подписывает каскад обязательных соглашений на столе ядра (после входа)
 * и окна подписи документов моста (.q-dialog:has(.sign-sheet)).
 */
export async function signDesktopAgreements(page) {
  await page.waitForFunction(
    () => !document.body.innerText.includes('Формируем документ'),
    { timeout: 30000 },
  ).catch(() => {});
  await page.waitForTimeout(500);
  for (let i = 0; i < 8; i++) {
    const clicked = await page.evaluate(() => {
      const portals = Array.from(document.querySelectorAll('[id^="q-portal--dialog--"]'))
        .filter((p) => getComputedStyle(p).display !== 'none');
      if (portals.length === 0) return false;
      const top = portals[portals.length - 1];
      const btn = Array.from(top.querySelectorAll('button'))
        .find((b) => b.textContent?.trim() === 'Подписать' && !b.disabled);
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center', behavior: 'instant' });
      btn.click();
      return true;
    });
    if (!clicked) break;
    await page.waitForTimeout(3500);
  }
}

export function closeFrameDialog(page, frame) {
  return closeDialog(page, frame);
}
