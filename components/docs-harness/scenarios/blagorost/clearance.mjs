// Сценарий: «Получение допуска (clearance) к Проекту/Компоненту».
// Свежий пайщик ivanpetrov без допуска к компоненту 49 открывает страницу
// компонента, нажимает «Принять участие» и заполняет отклик на приглашение.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loginAs, dismissOnboardingDialogs } from '../../lib/harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function loadFixture(username) {
  return JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../../state/participants/${username}.json`), 'utf8'),
  );
}
const COMPONENT_HASH = createHash('sha256').update('blago:project:49').digest('hex');

export const meta = {
  mode: 'docs',
  title: 'Получение допуска (clearance)',
  docPath: 'new/blagorost/clearance.md',
  assetsDir: 'assets/new/blagorost/clearance',
  role: 'participant',
  fixture: 'ivanpetrov',
  fixtures: ['ivanpetrov', 'ekaterina'],
  prepare: [
    'capital:01-programs',
    'capital:02-extension-config',
    'capital:04-contributor',
    'capital:05-additional-contributors',
    'capital:06-create-project-koshelek',
    'capital:07-master-and-plan',
  ],
};

export default async ({ page, shot, env }) => {
  const fixture = loadFixture('ivanpetrov');
  await loginAs(page, fixture);
  await dismissOnboardingDialogs(page);

  await page.goto(
    `${env.APP_PREFIX}/${env.COOPNAME}/capital-tracker/components/${COMPONENT_HASH}`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    document.querySelectorAll('[id^="q-portal--dialog--"]').forEach((p) => {
      if (p.textContent?.includes('Прочитайте и подпишите')) p.remove();
    });
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
  });
  await page.waitForSelector('button:has-text("Принять участие")', { timeout: 30_000 });

  await shot(
    page,
    '01-component-without-clearance',
    'Компонент «MVP v1» глазами пайщика без допуска: вкладки доступны для просмотра, а в шапке страницы — кнопка «Принять участие».',
  );

  await page.locator('button:has-text("Принять участие")').first().click({ force: true });
  await page.waitForSelector('div.q-dialog:visible:has-text("Откликнуться на приглашение")', { timeout: 15_000 });
  await page.waitForTimeout(800);

  await shot(
    page,
    '02-clearance-dialog',
    'Диалог «Откликнуться на приглашение»: путь к проекту и компоненту и поле «Опишите какой взнос вы можете внести в проект» — его значение подставляется из раздела «О себе».',
  );

  const about = page.locator('div.q-dialog:visible textarea').first();
  await about.fill(
    'Я разрабатываю Vue-приложения уже семь лет, недавно собрал кошелёк на Quasar для другого кооператива. Готов взять виджеты балансов, экран операций и работу с дизайн-системой. Идею кошелька участвовал обсуждать в чате — есть пара уточнений к тому, как считается доступная сумма для возврата.',
  );
  await page.waitForTimeout(700);

  await shot(
    page,
    '03-clearance-with-about',
    'Тот же диалог с заполненным описанием вклада: кнопка «Отправить отклик» активна, отклик уходит председателю на одобрение.',
  );
};
