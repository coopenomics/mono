// Приём гарантийного возврата председателем участка — общий поток для
// сценариев (обычный заказ и заказ из остатка кооператива).
//
// Поток двухступенчатый и одинаков для любого заказа: удалённое решение по
// фотографиям (пригласить на осмотр либо отказать) → очный осмотр с приёмом.
// Различается только то, что при этом происходит с имуществом, — поэтому
// подписи кадров сценарий задаёт свои.

import { cleanViteOverlays, env } from './harness.mjs';
import { confirmDesktopSign, openMarketPage, waitFrameBody } from './marketplace-frame.mjs';

/**
 * Проводит первое заявление в ленте участка через обе ступени до приёма.
 *
 * @param {object} ctx — контекст сценария: page, shot, expect.
 * @param {object} texts — тексты, которые вводит председатель.
 * @param {object} captions — подписи кадров по ключам шагов; описание кадра
 *   привязано к смыслу конкретного сценария, поэтому задаётся снаружи.
 */
export async function acceptFirstReturnClaim({ page, shot, expect }, { texts, captions }) {
  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/returns`,
    null,
    { timeout: 60000 },
  );
  await waitFrameBody(frame, (t) => t.includes('заявлени'), { timeout: 90000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await cleanViteOverlays(page);

  // Заявление пайщика подано предыдущим сценарием — в ленте участка оно
  // обязано быть, иначе принимать нечего.
  const claimRow = frame.locator('.return-row').first();
  await claimRow.waitFor({ state: 'visible', timeout: 30000 });

  await shot(page, '01-claims-list', captions.list);

  await claimRow.click();
  await waitFrameBody(
    frame,
    (t) => t.includes('Хронология') || t.includes('Обращение'),
    { timeout: 30000 },
  ).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(page, '02-claim-detail', captions.detail);

  // ── Ступень 1: удалённое решение ────────────────────────────────────────
  await frame.locator('button:has-text("Принять решение")').first().click({ timeout: 20000 });

  // Диалоги двух ступеней различаем по заголовку, а не по `.first()`: на
  // переходе между ними в разметке недолго живут оба, и безымянный селектор
  // может поймать закрывающийся.
  const remoteDialog = frame.locator('.mp-takeover').filter({ hasText: 'Удалённое решение' }).first();
  await remoteDialog.waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(600);

  // Приглашение на очный осмотр выбрано по умолчанию; комментарий при нём
  // необязателен, но в документации важно показать, что пайщику пишут.
  await remoteDialog.locator('textarea').first().fill(texts.visitInvite);
  await cleanViteOverlays(page);

  await shot(page, '03-remote-decision', captions.remoteDecision);

  await remoteDialog.locator('.mp-takeover__confirm').click();
  await confirmDesktopSign(page, { firstTimeout: 6000 }).catch(() => {});

  // После приглашения заявление переходит в «Приглашение на участок», и на
  // карточке появляется второе действие — «Приём имущества» (очный осмотр).
  const onSiteBtn = frame.locator('button:has-text("Приём имущества")').first();
  await onSiteBtn.waitFor({ state: 'visible', timeout: 90000 });
  await page.waitForTimeout(1200);
  await cleanViteOverlays(page);

  await shot(page, '04-approved-for-visit', captions.approvedForVisit);

  // ── Ступень 2: очный осмотр и приём ─────────────────────────────────────
  await onSiteBtn.click();

  const onSiteDialog = frame.locator('.mp-takeover').filter({ hasText: 'Очный осмотр по заявлению' }).first();
  await onSiteDialog.waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(600);

  // Результат осмотра — обязательное поле: без него кнопка подтверждения
  // остаётся заблокированной.
  await onSiteDialog.locator('textarea').first().fill(texts.inspectionResult);
  await page.waitForTimeout(400);
  await cleanViteOverlays(page);

  await shot(page, '05-onsite-inspection', captions.onsiteInspection);

  await onSiteDialog.locator('.mp-takeover__confirm').click();
  await confirmDesktopSign(page, { firstTimeout: 6000 }).catch(() => {});

  // Приём возврата — движение средств на цепи плюс зачисление имущества на
  // склад, ждём дольше обычного.
  await frame.locator('text=Восстановлено пайщику').first().waitFor({ state: 'visible', timeout: 120000 });
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(page, '06-return-accepted', captions.accepted, {
    expect: async () => {
      // Деньги вернулись — это и есть результат приёма, а не сам факт клика.
      await expect(frame.locator('text=Восстановлено пайщику').first()).toBeVisible({ timeout: 20000 });
      // Решение окончательное — действий по заявлению больше нет.
      await expect(frame.locator('button:has-text("Приём имущества")')).toHaveCount(0);
      await expect(frame.locator('button:has-text("Принять решение")')).toHaveCount(0);
    },
  });
}
