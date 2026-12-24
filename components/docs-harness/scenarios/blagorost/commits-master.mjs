// Сценарий: «Приёмка коммитов мастером» — взгляд со стороны мастера компонента.
//
// Готовится через seed-фазы 01..09 + 10a (pending-commit без приёмки).
// На цепочке остаётся один неутверждённый коммит ivanpetrov на 8 ч; мастер
// `ant` видит его на вкладке «На проверке» страницы «Коммиты».
//
// Кадры:
//   03-master-commits  — вкладка «На проверке»: сводка и строка коммита
//                        ivanpetrov'а в статусе «Ожидает» с кнопками.
//   04-approve-confirm — диалог подтверждения «Одобрить коммит?».
//   05-after-approve   — тот же список после одобрения: статус «Одобрен»,
//                        действия в строке исчезли.

import { loginAsChairman, dismissOnboardingDialogs } from '../../lib/harness.mjs';

export const meta = {
  title: 'Приёмка коммитов мастером',
  docPath: 'new/blagorost/commits.md',
  assetsDir: 'assets/new/blagorost/commits',
  role: 'chairman',
  fixture: 'ant',
  fixtures: ['ivanpetrov', 'ekaterina'],
  prepare: [
    'capital:01-programs',
    'capital:02-extension-config',
    'capital:04-contributor',
    'capital:05-additional-contributors',
    'capital:06-create-project-koshelek',
    'capital:07-master-and-plan',
    'capital:07b-clearance-all',
    'capital:08-investments', // запускает компонент в работу.
                              // Запустить компонент в работу можно только когда:
                              //   (1) у компонента уже есть мастер (иначе коммиты некому принимать);
                              //   (2) родительский проект уже в работе (иначе компонент окажется в работе под
                              //       незапущенным или закрытым проектом).
                              // Поэтому ему предшествуют создание проекта и компонента, назначение мастера и
                              // согласование участия — и сначала запускается родительский проект, потом компонент.
    'capital:09-tasks',
    'capital:10a-pending-commit',
  ],
};

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

async function dropPersistentSign(page) {
  await page.evaluate(() => {
    document.querySelectorAll('[id^="q-portal--dialog--"]').forEach((p) => {
      if (p.textContent?.includes('Прочитайте и подпишите')) p.remove();
    });
  });
}

export default async ({ page, context, shot, env }) => {
  await loginAsChairman(page, context);
  await dismissOnboardingDialogs(page);

  // Вкладка «На проверке» открывается сразу по ?tab=review.
  await page.goto(
    `${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/commits?tab=review`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await dropPersistentSign(page);
  await page.waitForTimeout(500);
  await clearNotifications(page);

  // Ждём строку pending-коммита и кнопки действий мастера.
  const approveBtn = page.locator('button:has-text("Одобрить")').first();
  await approveBtn.waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);

  await shot(
    page,
    '03-master-commits',
    'Вкладка «На проверке» у мастера компонента: сводка ожидающих коммитов и строка коммита Иванова И. И. на 8 ч — статус «Ожидает», справа кнопки «Одобрить» и «Отклонить».',
  );

  await approveBtn.click();
  const confirmDialog = page.locator('div.q-dialog:visible').last();
  await confirmDialog.waitFor({ state: 'visible', timeout: 15000 });
  await confirmDialog.locator('text=Одобрить коммит?').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(600);
  await clearNotifications(page);

  await shot(
    page,
    '04-approve-confirm',
    'Диалог подтверждения приёмки коммита: «Одобрить коммит?» с пояснением, что часы и себестоимость фиксируются без возможности отмены; кнопки «Отмена» и «Одобрить».',
  );

  await confirmDialog.locator('button:has-text("Одобрить")').click();
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForSelector('text=Одобрен', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await clearNotifications(page);

  await shot(
    page,
    '05-after-approve',
    'Та же вкладка после одобрения: статус коммита стал «Одобрен», кнопки действий в строке исчезли — часы исполнителя перешли в подтверждённые.',
  );
};
