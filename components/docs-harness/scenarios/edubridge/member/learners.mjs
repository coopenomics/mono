// Сценарий: обучающиеся ученика — список и добавление.

import { loginAs } from '../../../lib/harness.mjs';
import { EDU, loadFixture, openAppPage, settleAfterLogin, fill, waitText } from '../../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'edubridge.enrollment',
  title: 'Обучающиеся',
  docPath: 'new/edubridge/member/learners.md',
  assetsDir: 'assets/new/edubridge/member/learners',
  role: 'user',
  fixtures: ['gromova'],
  prepare: ['edubridge:01-install', 'edubridge:02-course', 'edubridge:04-member'],
};

export default async ({ page, shot }) => {
  await loginAs(page, loadFixture(EDU.PARENT));
  await settleAfterLogin(page);
  const frame = await openAppPage(page, EDU.member('learners'), EDU.LEARNER_NAME);
  await shot(page, '01-learners', 'Обучающиеся — те, кто проходит курс: сам пайщик или тот, кого он записывает. У каждого — способ получения доступа и число подписок.');

  // Кнопка шапки рисуется столом ядра по команде моста setActions.
  await page.locator('button:has-text("Добавить обучающегося")').first().click();
  await waitText(frame, 'Фамилия, имя, отчество', 15000);
  await page.waitForTimeout(500);
  const other = frame.locator('text=Другой человек').first();
  if (await other.isVisible().catch(() => false)) await other.click();
  await fill(frame, 'Фамилия, имя, отчество', 'Громова Вера Николаевна');
  // Доступ выдаётся на адрес почты: Skillspace и GetCourse другого не принимают.
  await fill(frame, 'Электронная почта', 'gromova.vera@example.com');
  await shot(page, '02-new-learner', 'Новый обучающийся: фамилия, имя, отчество и способ получения доступа — очно по коду пропуска, на электронную почту или в Telegram. На этот адрес направляется доступ к курсу.');

  await frame.locator('.q-dialog button:has-text("Добавить")').last().click();
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, '03-added', 'Обучающийся добавлен. Записать его на курс можно из каталога либо из его карточки.');
};
