// Сценарий: admin-стол «Модерация предложений» (Эпик 3 / Story 3.6).
// Председатель видит ленту offer'ов в статусе PENDING_MODERATION,
// поданных поставщиками через `marketplaceCreateOffer`. Одобрение через
// `marketplaceApproveOffer` переводит offer в APPROVED → виден в публичном
// каталоге Story 3.5. Канон UI — CatalogOfferCard (UX-DR10) с slot actions.

import { cleanViteOverlays, env, loginAsChairman } from '../../../lib/harness.mjs';
import { runSeedPhase } from '../../../lib/fixtures.mjs';
import { FRAME_SEL, marketFrame, openMarketPage, waitFrameText } from '../../../lib/marketplace-frame.mjs';

/**
 * Гарантийный срок возврата, который председатель назначает предложению при
 * одобрении. Ненулевой намеренно: срок снимается в заказ при оформлении и
 * превращается в дату окончания гарантии на выдаче, так что задним числом его
 * не поднять. С нулём вся ветка гарантийного возврата на стенде недостижима.
 */
const WARRANTY_DAYS = 3;

export const meta = {
  mode: 'docs',
  feature: 'marketplace.offer',
  cases: ['mkt.offer.happy.02'],
  prepare: ['marketplace:01-l1-accept', 'marketplace:02-branches', 'marketplace:03-assign-branches', 'marketplace:04-supplier'],
  title: 'Стол председателя — модерация предложений',
  docPath: 'new/marketplace/admin/moderation.md',
  assetsDir: 'assets/new/marketplace/admin/moderation',
  role: 'chairman',
};

export default async ({ page, shot, expect }) => {
  // Network probe регистрируем ДО любого navigate — иначе можем пропустить
  // mutation на startup. Считаем ВСЕ POST на /v1/graphql.
  let approveSent = false;
  let approveStatus = null;
  let allGraphqlPosts = 0;
  page.on('request', (req) => {
    if (req.url().includes('/v1/graphql') && req.method() === 'POST') {
      allGraphqlPosts += 1;
      try {
        const body = req.postData() || '';
        if (/approveOffer|ApproveOffer/.test(body)) approveSent = true;
      } catch {}
    }
  });
  page.on('response', async (res) => {
    if (approveSent && approveStatus === null && res.url().includes('/v1/graphql')) {
      try {
        const body = await res.text();
        if (body.includes('approveOffer')) approveStatus = res.status();
      } catch {}
    }
  });
  page.on('pageerror', (err) => console.log(`[page-error] ${err.message}`));

  await loginAsChairman(page);
  await page.evaluate(() => localStorage.setItem('harness:noBranchOverlay', '1'));

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/moderation`,
    null,
    { timeout: 90000 },
  );
  // Ждём заголовок страницы — надёжнее timeout'а на холодный Vite optimizeDeps.
  await waitFrameText(frame, 'Модерация предложений', 90000).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-moderation-list',
    `Лента offer'ов в статусе PENDING_MODERATION, ожидающих одобрения председателем. URL: \`${page.url()}\`. Каждая карточка — CatalogOfferCard (UX-DR10) со статус-чипом «На модерации» и per-card action «Одобрить».`,
  );

  // Если в ленте есть хотя бы один offer — открыть диалог подтверждения и снять.
  const firstApprove = frame.locator('.q-card button:has-text("Одобрить")').first();
  if (await firstApprove.count()) {
    await firstApprove.click();
    // Quasar Dialog имеет анимацию ~300ms; до конца transition её inner
    // получает actual visibility. Раньше ждали 700ms — мало для слабой машины.
    await frame.locator('.q-dialog__inner').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(800);

    // Гарантийный срок возврата задаётся здесь и больше нигде: поле диалога
    // предзаполнено нулём, а ноль означает «возврат по этому предложению не
    // предусмотрен вовсе». Срок фиксируется в заказе при его оформлении и
    // превращается в дату окончания гарантии на выдаче — поднять его задним
    // числом уже нельзя. Поэтому ставим 30 дней: без этого вся ветка
    // гарантийного возврата на стенде недостижима.
    const warrantyInput = frame.locator('.q-dialog__inner input').first();
    await warrantyInput.waitFor({ state: 'visible', timeout: 10000 });
    await warrantyInput.fill(String(WARRANTY_DAYS));

    await cleanViteOverlays(page);
    await shot(
      page,
      '02-moderation-confirm-dialog',
      `Диалог подтверждения одобрения. Председатель задаёт здесь гарантийный срок возврата — ${WARRANTY_DAYS} дней: столько у пайщика будет на возврат имущества после выдачи. Ноль означал бы, что возврат по предложению не предусмотрен. По «Одобрить» предложение появляется в публичном каталоге.`,
    );

    // OK-кнопка Quasar Dialog. Теперь когда SDK содержит Mutations.Marketplace.ApproveOffer,
    // onOk callback в ChairmanModerationPage реально дойдёт до approveOffer и
    // mutation пойдёт в /v1/graphql. Это force-click чтобы обойти возможные
    // pointer-events overlay'и.
    const okBtn = frame.locator('.q-dialog__inner button:has-text("Одобрить")').first();
    await okBtn.waitFor({ state: 'visible', timeout: 5000 });
    await okBtn.click({ force: true });

    // Ждём пока mutation реально отправится — Apollo может холодно стартануть.
    let waited = 0;
    while (!approveSent && waited < 10000) {
      await page.waitForTimeout(200);
      waited += 200;
    }
    console.log(`[offer-moderation] approve mutation sent=${approveSent} status=${approveStatus} waitedMs=${waited} totalGraphqlPosts=${allGraphqlPosts}`);

    // Витрина фонового поставщика (фаза 06) до этого момента лежала в
    // PENDING_MODERATION — ради кадров пустой витрины и списка модерации.
    // Одобряем её той же властью председателя ДО финального кадра: очередь
    // на нём обязана быть пустой, а дальше по цепочке каталог — полным.
  runSeedPhase('06b-approve-catalog', { log: (m) => console.log(`[offer-moderation] ${m}`) });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator(FRAME_SEL).first().waitFor({ state: 'visible', timeout: 60000 });
    const frameAfter = marketFrame(page);
    await frameAfter.locator('body *').first().waitFor({ timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await cleanViteOverlays(page);
    await shot(
      page,
      '03-moderation-after-approve',
      'Лента модерации после одобрения: предложение пропадает из очереди и становится доступным в публичном каталоге кооператива.',
      {
        expect: async (p) => {
          // Проверяем результат модерации, а не факт клика: очередь обязана
          // опустеть, иначе одобрение не доехало до сервера.
          await expect(frameAfter.locator('text=Очередь модерации пуста').first()).toBeVisible({ timeout: 20000 });
          await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
        },
      },
    );
  }

};
