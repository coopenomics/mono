// Сценарий: восстановление доступа пайщика по ссылке из письма (CoopID).
//
// Пайщик открывает /auth/recover, вводит почту, получает письмо со ссылкой
// (Mailpit), переходит по ней и видит экран задания нового пароля. Сценарий
// снимает запрос ссылки, подтверждение отправки и экран нового пароля до
// отправки формы — чтобы не менять пароль фикстуры посреди сюиты.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recoveryTokenFromMail } from '../../lib/mailpit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../state/participants/ekaterina.json'), 'utf8'));

export const meta = {
  title: 'Восстановление доступа',
  docPath: 'new/auth/recover.md',
  assetsDir: 'assets/new/auth/recover',
  role: 'participant',
  fixture: 'ekaterina',
  fixtures: ['ekaterina'],
};

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

export default async ({ page, shot, env }) => {
  // --- 1. Запрос ссылки ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/auth/recover`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button:has-text("Отправить ссылку")', { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(800);
  await clearNotifications(page);
  await shot(
    page,
    '01-request',
    'Экран «Восстановление доступа»: поле «Электронная почта» и кнопка «Отправить ссылку». В шапке — «Регистрация», внизу — «Вернуться ко входу».',
  );

  await page.locator('input[type="email"]').first().fill(FIXTURE.email);
  await page.waitForTimeout(300);
  await shot(
    page,
    '02-request-filled',
    'Почта пайщика введена; кнопка «Отправить ссылку» активна.',
  );

  await page.locator('button:has-text("Отправить ссылку")').first().click();
  await page.waitForSelector('text=Если этот адрес зарегистрирован', { timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(600);
  await clearNotifications(page);
  await shot(
    page,
    '03-sent',
    'Ссылка отправлена: экран показывает нейтральное подтверждение — если адрес зарегистрирован, письмо со ссылкой на смену пароля отправлено; ссылка действует 5 минут и открывается один раз.',
  );

  // --- 2. Переход по ссылке из письма ---
  const token = await recoveryTokenFromMail(FIXTURE.email);
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/auth/recover/${encodeURIComponent(token)}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForSelector('label:has-text("Новый пароль")', { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await clearNotifications(page);
  await shot(
    page,
    '04-confirm',
    'Экран подтверждения восстановления: платформа показывает, для какой почты восстанавливается доступ, и просит задать новый пароль дважды. Кнопка «Восстановить доступ» перевыпустит ключ и сразу откроет кабинет.',
  );

  const pwd = page.locator('label:has-text("Новый пароль")').first().locator('input').first();
  await pwd.fill('NovyyParol!23');
  await page.locator('label:has-text("Повторите пароль")').first().locator('input').first().fill('NovyyParol!23');
  await page.waitForTimeout(400);
  await shot(
    page,
    '05-confirm-filled',
    'Новый пароль введён и повторён — кнопка «Восстановить доступ» активна. После подтверждения старый пароль и ключ перестают действовать.',
  );
};
