// Сценарий: Председатель кооператива принимает ЦПП «Стол заказов».
// Эпик 1 / Story 1.9-1.10 — L1 онбординг кооператива.
//
// Председатель видит статус ЦПП (active / not_accepted) и кнопку
// «Принять ЦПП Marketplace». После клика — диалог подтверждения с
// stub `accepted_by_board_decision_id` (в MVP — текстовая ссылка;
// полноценная повестка совета — FR40 / Эпик 8, Phase 2).
//
// Фикстура: chairman кооператива (ant, Иван Иванов).

import { loginAsChairman, dismissOnboardingDialogs } from '../../../lib/harness.mjs';
import { runSeedPhase } from '../../../lib/fixtures.mjs';
import { confirmDesktopSign, openMarketPage, signDesktopAgreements } from '../../../lib/marketplace-frame.mjs';

export const meta = {
  mode: 'docs',
  // Сценарий живёт в группе L0 сюиты: раннер прогоняет её ДО глобальных
  // prepare-фаз, поэтому ЦПП здесь ещё не принята и процесс снимается живым.
  // Первый документ председатель выносит на совет кликами; голоса совета,
  // протокол и второй документ доводит фаза 01-l1-accept (runSeedPhase) —
  // она подхватывает уже опубликованное решение по hash шага.
  feature: 'marketplace.onboarding',
  cases: ['mkt.onb.ui.02'],
  title: 'L1 онбординг — приём ЦПП «Стол заказов» кооперативом',
  docPath: 'new/marketplace/connection/coop-accept-cpp.md',
  assetsDir: 'assets/new/marketplace/connection/coop-accept-cpp',
  role: 'chairman',
};

export default async ({ page, context, shot, env, expect }) => {
  await loginAsChairman(page, context);
  await signDesktopAgreements(page);
  await dismissOnboardingDialogs(page);

  const frame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/onboarding/coop-cpp`,
    'Подключение ЦПП',
    { timeout: 90000 },
  );

  // Карточка подключения советом (CouncilOnboardingCard): «Объявить все (N)»
  // либо «Объявить вопрос», подтверждение «Объявить», метка «В совете».
  const announceBtn = frame.locator('button:has-text("Объявить все"), button:has-text("Объявить вопрос"), button:has-text("Объявить собрание совета")').first();
  const notAccepted = (await announceBtn.count()) > 0;

  await shot(
    page,
    '01-status',
    'Страница подключения ЦПП «Стол заказов». Совет утверждает два документа по очереди — Положение ЦПП и шаблон публичной оферты; пока оба не утверждены, статус «Не подключено», а шаги добавления участков и пунктов выдачи заблокированы.',
  );

  if (notAccepted) {
    await announceBtn.click();
    await frame.locator('.q-dialog').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(800);

    await shot(
      page,
      '02-announce-dialog',
      'Подтверждение объявления: проекты решений по вопросам направляются в совет по порядку — Положение о ЦПП «Стол заказов» и шаблон публичной оферты. Кнопка «Объявить» подписывает проекты и выносит их на повестку совета.',
    );

    await frame.locator('.q-dialog button:has-text("Объявить")').last().click();
    await confirmDesktopSign(page, { max: 6, firstTimeout: 15000 });
    await page.waitForTimeout(2000);
    await signDesktopAgreements(page);
    await frame.locator('text=В совете').or(frame.locator('text=Ожидаем решение совета')).first()
      .waitFor({ state: 'visible', timeout: 120000 });
    await page.waitForTimeout(800);
    await dismissOnboardingDialogs(page);

    await shot(
      page,
      '03-waiting-council',
      'Вопросы направлены в совет: у шагов метка «В совете». Члены совета голосуют на своём столе, после протокола председателя документ считается утверждённым.',
    );

    // Голоса трёх членов совета, протокол, исполнение и второй документ —
    // фаза 01: она подхватывает опубликованное решение по hash шага и не
    // создаёт дубликата. В жизни это делает совет на своём столе.
    runSeedPhase('01-l1-accept', { log: (m) => console.log(`[coop-accept-cpp] ${m}`) });
  }

  // После утверждения страница подключения закрывается (маршрут с gate), а у
  // председателя открываются рабочие страницы стола администратора.
  const ordersFrame = await openMarketPage(
    page,
    `${env.APP_PREFIX}/${env.COOPNAME}/market-admin/orders`,
    'Реестр заказов',
    { timeout: 90000 },
  );

  await shot(
    page,
    '04-connected',
    'ЦПП «Стол заказов» подключена: совет утвердил Положение и шаблон оферты, оферта зарегистрирована. Страница подключения закрылась, у председателя открылся стол администратора — первым делом реестр заказов.',
    {
      expect: async (p) => {
        await expect(p.locator('header, .q-header').locator('text=Реестр заказов').first()).toBeVisible({ timeout: 30000 });
        await expect(p.locator('text=Недостаточно прав доступа')).toHaveCount(0);
      },
    },
  );
};
