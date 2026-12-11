// Сценарий: оператор участка ставит закрывающую подпись на акте приёмки.
//
// Порядок подписей при приёмке: сначала поставщик (очно, в момент передачи
// имущества), затем оператор участка. Только после закрывающей подписи
// имущество оприходуется на склад участка и становится доступным к выдаче.
//
// Закрывающую подпись на участке накладывает ОПЕРАТОР (решение владельца
// 2026-08-13): председатель совета кооператива в Столе заказов не участвует.
// On-chain действие и роль в коде прежние — сменились только имена, которые
// читает человек.
//
// Прежняя версия сценария требовала ручного ввода «ID кооперативного участка»
// — такого шага больше нет: активный участок берётся из контекста стола.
//
// Фикстура: chairkrg / Иванов Пётр Сергеевич — оператор Красногорск.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { confirmDesktopSign, openMarketPage } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

export const meta = {
  title: 'Стол ПВЗ — закрывающая подпись приёмки',
  assetsDir: 'assets/new/marketplace/operator/apl-reception-chairman-sign',
  role: 'user',
  mode: 'docs',
  fixture: 'chairkrg',
  fixtures: ['chairkrg'],
  feature: 'marketplace.supply',
  cases: ['mkt.supply.happy.03'],
  prepare: [
    'marketplace:01-l1-accept',
    'marketplace:02-branches',
    'marketplace:03-assign-branches',
    'marketplace:04-supplier',
    'marketplace:05-sign-offer',
    'marketplace-deposits:fund',
  ],
};

export default async ({ page, shot, expect }) => {
  await loginAs(page, loadFixture('chairkrg'));
  await pickBranchIfAsked(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-pvz/reception`,
    'Ожидаемые поставки',
    { timeout: 60000 },
  );
  await page.waitForTimeout(2500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '01-waiting-chairman',
    'Акт приёмки после подписи поставщика: на карточке видно время приёмки и время подписи поставщика, статус — «Ждёт оприходования». Имущество ещё не на складе участка.',
    {
      expect: async (p) => {
        await expect(frame.locator('text=Ждёт оприходования').first()).toBeVisible({ timeout: 20000 });
        await expect(frame.locator('text=Поставщик подписал').first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );

  // Действие на карточке подписано как «Оприходовать» (до 17.11.2026 — «Подписать
  // оператором»: подпись оператора и есть оприходование имущества); смешивать
  // text= и CSS в одном селекторе нельзя — Playwright такой список не разбирает.
  await frame.getByText('Оприходовать', { exact: true }).first().click();
  await page.waitForTimeout(5000);
  await cleanViteOverlays(page);

  await shot(
    page,
    '02-sign-dialog',
    'Акт перед закрывающей подписью: состав партии и сумма поставки. Подпись оператора участка завершает приёмку.',
  );

  // Кнопка подтверждения — в подвале диалога, а не на карточке под ним.
  // При включённом адресном хранении (Эпик 19) диалог двухшаговый:
  // «Сверка» → «Продолжить» → «Оприходование» → «Подписать и оприходовать».
  // Без адресного хранения шаг один, и кнопка называется просто «Подписать».
  const nextBtn = frame.locator('.q-dialog button:has-text("Продолжить")').last();
  if (await nextBtn.count()) {
    await nextBtn.click();
    await page.waitForTimeout(2000);
    await cleanViteOverlays(page);
    await shot(
      page,
      '02b-posting-step',
      'Шаг «Оприходование»: принятое имущество можно сразу разложить по местам — в бокс или ячейку склада. Указание места не обязательно: неразложенное останется в колонке «Поступило» стола раскладки, откуда его можно разместить позже.',
    );
  }
  await frame.locator('.q-dialog button:has-text("Подписать")').last().click();
  await confirmDesktopSign(page, { max: 4, firstTimeout: 15000 });
  await page.waitForTimeout(10000);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await cleanViteOverlays(page);

  await shot(
    page,
    '03-after-sign',
    'Приёмка завершена: акт подписан обеими сторонами, имущество оприходовано на склад участка и готово к выдаче заказчикам.',
    {
      preserveNotifications: true,
      expect: async () => {
        // Ожидание подписи оператора обязано исчезнуть.
        await expect(frame.locator('text=Ждёт оприходования')).toHaveCount(0, { timeout: 20000 });
      },
    },
  );
};
