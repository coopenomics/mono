// Сценарий: вход пайщика в систему (роль participant).
//
// С 24.09.2026 форма входа принимает почту и «Пароль или ключ доступа». Если
// введён ключ (WIF) действующего пайщика без пароля, вход переходит на шаг
// «Придумайте пароль» и после задания пароля сразу открывает стол пайщика.
// Права на стол уже есть (фикстура создана засевом стенда).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passFirstLoginAgreements, HARNESS_PASSWORD } from '../../lib/harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../state/participants/ivanpetrov.json'), 'utf8'));

export const meta = {
  title: 'Вход пайщика в систему',
  docPath: 'new/auth/signin.md',
  assetsDir: 'assets/new/auth/signin',
  role: 'participant',
  fixture: 'ivanpetrov',
  fixtures: ['ivanpetrov'],
};

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

export default async ({ page, shot, env }) => {
  // --- 1. Форма входа ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/auth/signin`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button:has-text("Войти")', { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await clearNotifications(page);
  await shot(
    page,
    '01-form',
    'Форма входа: поля «Электронная почта» и «Пароль или ключ доступа», кнопка «Войти». В шапке — «Регистрация», внизу — «Потеряли ключ?» и «Нет аккаунта?»',
  );

  // --- 2. Ввод почты и ключа доступа ---
  await page.locator('input[type="email"]').first().fill(FIXTURE.email);
  await page.locator('input[type="password"]').first().fill(FIXTURE.wif);
  await page.waitForTimeout(400);
  await shot(
    page,
    '02-filled',
    'Форма заполнена: почта пайщика и ключ доступа (скрыт точками). Кнопка «Войти» активна.',
  );

  // --- 3. Вход по ключу переводит на шаг задания пароля ---
  await page.locator('button:has-text("Войти")').click();
  const newPassword = page.locator('label:has-text("Новый пароль") input').first();
  const migrateAsked = await newPassword.waitFor({ state: 'visible', timeout: 25_000 }).then(() => true).catch(() => false);
  if (!migrateAsked) {
    await shot(
      page,
      '03-after-login',
      'Вход выполнен по паролю — платформа открывает стол пайщика.',
    );
  } else {
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(600);
    await clearNotifications(page);
    await shot(
      page,
      '03-set-password',
      'Шаг «Придумайте пароль»: вход по ключу доступа переводит к заданию пароля для входа с любого устройства; поля «Новый пароль» и «Повторите пароль», кнопка «Задать пароль и войти».',
    );
    await newPassword.fill(HARNESS_PASSWORD);
    await page.locator('label:has-text("Повторите пароль") input').first().fill(HARNESS_PASSWORD);
    await page.locator('button:has-text("Задать пароль и войти")').click();
  }

  // После входа кабинет пайщика; первый вход может показать каскад соглашений.
  await page.waitForFunction(() => !/auth\/signin/.test(window.location.href), { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await passFirstLoginAgreements(page).catch(() => {});
  await page.waitForFunction(
    () => !document.body.innerText.includes('Формируем документ'),
    { timeout: 30_000 },
  ).catch(() => {});
  await page.waitForTimeout(1500);
  await clearNotifications(page);

  // --- 4. Рабочий стол пайщика ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/user/wallet`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await clearNotifications(page);
  await shot(
    page,
    '04-wallet',
    'Стол пайщика после входа: в меню слева — разделы «Кошелёк», «Удостоверение», «Реквизиты», «Документы», «Платежи», «Собрания», «Контакты», «Настройки»; в карточке учётной записи — ФИО, роль «Пайщик» и кнопка «Выйти».',
  );
};
