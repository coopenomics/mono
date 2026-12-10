// Сценарий: подпись акта приёма-передачи поставщиком.
//
// После того как оператор сверил партию и «Сформировал акты», у поставщика
// всплывает persistent-оверлей подписи на месте: акт с фактом приёмки —
// количество и цена после корректировок оператора — и кнопка «Подписать
// поставку». Прежде этот оверлей молча подписывал каскад passFirstLoginAgreements
// внутри loginAs, и процесс в документацию не попадал; теперь автоподпись
// выключена и подпись снимается кадрами.
//
// Фикстура: ivanpetrov / Петров Иван Сергеевич.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanViteOverlays, env, loginAs, pickBranchIfAsked } from '../../../lib/harness.mjs';
import { OVERLAY_FRAME_SEL, confirmDesktopSign, openMarketPage, waitOverlayFrame } from '../../../lib/marketplace-frame.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const loadFixture = (username) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../state/participants/${username}.json`), 'utf8'));

export const meta = {
  title: 'Стол поставщика — партия на приёмке',
  docPath: 'new/marketplace/offerer/reception-sign.md',
  assetsDir: 'assets/new/marketplace/offerer/reception-sign',
  role: 'user',
  mode: 'docs',
  fixture: 'ivanpetrov',
  fixtures: ['ivanpetrov'],
  feature: 'marketplace.supply',
  cases: ['mkt.supply.side.08'],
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
  // Автоподпись выключена: соглашения первого входа ivanpetrov уже подписаны
  // раньше по цепочке, а оверлей акта обязан попасть в кадр, а не в каскад.
  await loginAs(page, loadFixture('ivanpetrov'), { signAgreements: false });
  await pickBranchIfAsked(page);

  // Оверлей подписи на месте — persistent: пока акт не подписан (или приёмка
  // не отменена), увести окно нельзя.
  // Кнопка экрана подписи поставщика — «Подписать акты» (общий экран подписи
  // актов с 01.11.2026, прежняя подпись «Подписать поставку»). Со старой
  // подписью сценарий молча пропускал подпись, и приёмка вставала на
  // «Ждёт подписи поставщика».
  let gateFrame = await waitOverlayFrame(page, 'Подписать акты', { timeout: 30000 }).catch(() => null);
  // Оверлей поднимает лента изменений стола: на столе пайщика (первая страница
  // после входа) он может не успеть — открываем стол поставщика и ждём ещё.
  // Без подписи оверлей закрывает собой любую страницу, и кадр партии не снять.
  if (!gateFrame) {
    await openMarketPage(
      page,
      `${env.APP_PREFIX}/${env.COOPNAME}/market-supplier/supply-prep`,
      null,
      { timeout: 60000 },
    );
    gateFrame = await waitOverlayFrame(page, 'Подписать акты', { timeout: 45000 }).catch(() => null);
  }

  if (gateFrame) {
    await page.waitForTimeout(1000);
    await shot(
      page,
      '01-onsite-act',
      'Акт приёма-передачи на подписи у поставщика: состав по факту приёмки — количество и цена уже с корректировками оператора (недовес, уценка). Поставщик видит, что именно принимает кооператив, до своей подписи; несогласие означает возврат акта оператору на пересборку.',
    );

    await gateFrame.locator('button:has-text("Подписать акты")').first().click();
    await confirmDesktopSign(page, { max: 4, firstTimeout: 15000 });
    await page.locator(OVERLAY_FRAME_SEL).waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await cleanViteOverlays(page);

    await shot(
      page,
      '02-signed',
      'Подпись поставлена: оверлей закрылся, акт передан председателю участка на закрывающую подпись. Только после неё имущество встаёт на баланс кооператива.',
    );
  }

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-supplier/supply-prep`,
    null,
    { timeout: 60000 },
  );
  // Страница — таблица партий: заголовка «Сформированные партии» больше нет,
  // ждём строку партии на участок.
  await frame.locator('tbody tr').filter({ hasText: 'Красногорск' }).first().waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await cleanViteOverlays(page);

  await shot(
    page,
    '03-party-in-reception',
    'Партия глазами поставщика, пока идёт приёмка на участке: показан цикл, участок, способ доставки и статус. Собственных действий на этом шаге нет — подпись поставщик ставит очно при передаче имущества, дальше акт закрывает председатель участка.',
    {
      expect: async (p) => {
        // Партия обязана быть в таблице: её пропажа здесь означала бы, что
        // поставщик теряет след отгруженного имущества.
        await expect(frame.locator('text=Красногорск').first()).toBeVisible({ timeout: 20000 });
        // Проверяем состояние партии, а не сумму: колонки с суммой в этой
        // таблице нет — показаны цикл, участок, вариант доставки и статус.
        await expect(frame.locator('text=Идёт приёмка').first()).toBeVisible({ timeout: 20000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );
};
