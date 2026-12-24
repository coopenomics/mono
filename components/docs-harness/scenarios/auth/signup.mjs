// Сценарий: вступление в пайщики — мастер регистрации нового пайщика.
//
// Проходит шаги актуального мастера /auth/signup: почта → код из письма
// (Mailpit) → заявление (тип «Физлицо», данные) → пароль входа → проверка
// заявления и согласий → собственноручная подпись → оплата вступительного
// взноса. Останавливается на экране оплаты: дальше нужен внешний платёж.
import { codeFromMail } from '../../lib/mailpit.mjs';
import { HARNESS_PASSWORD } from '../../lib/harness.mjs';

export const meta = {
  title: 'Вступление в пайщики',
  docPath: 'new/registration/join.md',
  assetsDir: 'assets/new/registration/join',
  role: 'anonymous',
};

async function clearNotifications(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.q-notification').forEach((n) => n.remove());
    document.querySelectorAll('.q-notifications__list > *').forEach((n) => n.remove());
  });
}

const visibleButton = (page, text) => page.locator(`button:visible:has-text("${text}")`).last();

export default async ({ page, shot, env }) => {
  const stamp = String(Date.now()).slice(-7);
  const email = `newmember.${stamp}@example.com`;

  // --- 1. Почта ---
  await page.goto(`${env.APP_PREFIX}/${env.COOPNAME}/auth/signup`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="email"]', { timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(800);
  await clearNotifications(page);
  await shot(
    page,
    '01-email-empty',
    'Экран «Вступление в пайщики»: шаг «Электронная почта». В шапке — кнопка «Вход» для тех, кто уже пайщик; слева на панели — шаги вступления и напоминание, что оно занимает десять минут.',
  );

  await page.locator('input[type="email"]').first().fill(email);
  await page.waitForFunction(
    () => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => /Продолжить/.test(b.textContent || ''));
      return !!btn && !btn.disabled;
    },
    { timeout: 20_000 },
  );
  await page.waitForTimeout(300);
  await shot(
    page,
    '02-email-filled',
    `Почта введена (${email}). Кнопка «Продолжить» активна после проверки адреса сервером.`,
  );

  await visibleButton(page, 'Продолжить').click();
  await page.waitForSelector('.otp-input__cell', { timeout: 30_000 });
  await page.waitForTimeout(800);
  await clearNotifications(page);
  await shot(
    page,
    '03-email-code',
    'Подтверждение почты: платформа отправила на адрес шестизначный код — шесть ячеек для цифр, кнопки «Отправить код повторно» и «Изменить адрес».',
  );

  const code = await codeFromMail(email);
  await page.locator('.otp-input__cell').first().click();
  await page.keyboard.type(code, { delay: 80 });
  await page.waitForSelector('text=Выберите тип аккаунта', { timeout: 30_000 });
  await page.waitForTimeout(600);
  await clearNotifications(page);

  // --- 2. Анкета: тип аккаунта и данные физлица ---
  await shot(
    page,
    '04-account-type',
    'Шаг «Заявление на вступление»: выбор типа аккаунта — «Физлицо», «ИП» или «Организация». От типа зависит форма заявления и размер вступительного взноса.',
  );

  await page.locator('.base-radio-card', { hasText: 'Физлицо' }).first().click();
  await page.waitForSelector('label:has-text("Фамилия")', { timeout: 15_000 });
  const fill = async (label, value) => {
    const input = page.locator(`label:has-text("${label}")`).first().locator('input,textarea').first();
    await input.click();
    await input.fill(String(value));
  };
  await fill('Фамилия', 'Новиков');
  await fill('Имя', 'Алексей');
  await fill('Отчество', 'Петрович');
  await fill('Адрес регистрации', 'г. Москва, ул. Тверская, д. 1');
  await page.waitForTimeout(900);
  const addrOption = page.locator('.q-menu .q-item:visible').first();
  if (await addrOption.isVisible().catch(() => false)) await addrOption.click();
  await fill('Дата рождения', '2000/01/15');
  const phone = page.locator('label:has-text("Номер телефона")').first().locator('input').first();
  await phone.click();
  await phone.fill('9161234567');
  await page.waitForTimeout(400);

  const consent = page.locator('.q-checkbox:has-text("согласие")').first();
  await consent.click();
  await page.waitForTimeout(400);
  await shot(
    page,
    '05-individual-form',
    'Форма заявления физлица заполнена: ФИО, адрес регистрации, дата рождения, телефон; отмечено согласие на обработку персональных данных.',
  );

  await visibleButton(page, 'Продолжить').click();
  await page.waitForTimeout(1800);

  // --- 3. Программа участия (если программ в кооперативе несколько) ---
  const programHeading = page.locator('text=Выберите программу, в которой вы хотите участвовать');
  if (await programHeading.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)) {
    await page.waitForTimeout(500);
    await clearNotifications(page);
    await shot(
      page,
      '06-program',
      'Шаг «Программа участия»: выбор одной из доступных программ кооператива — «Программа Генерация» или «Программа Благорост». От программы зависят заявление и условия взноса.',
    );
    await page.locator('.base-radio-card', { hasText: 'Программа Генерация' }).first().click();
    await page.waitForTimeout(400);
    await visibleButton(page, 'Продолжить').click();
  }

  // --- 4. Сведения о себе (анкета выбранной программы) ---
  const intakeHeading = page.locator('text=Сопроводительное письмо');
  if (await intakeHeading.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)) {
    await page.waitForTimeout(500);
    await clearNotifications(page);
    await shot(
      page,
      '07-intake',
      'Шаг «Сведения о себе»: анкета выбранной программы — сопроводительное письмо совету кооператива (не короче 200 символов) и ссылка на резюме или портфолио (необязательно).',
    );
    const letter = page.locator('textarea:visible').first();
    await letter.fill(
      'Разрабатываю веб-приложения на Vue и TypeScript уже более семи лет: собирал личные кабинеты, платёжные формы и виджеты на Quasar. Хочу участвовать в разработке цифрового кошелька пайщика, экранов операций и виджетов платформы, готов вести задачи от макета до релиза и помогать с дизайн-системой.',
    );
    const resume = page.locator('input[placeholder="https://"]:visible').first();
    if (await resume.isVisible().catch(() => false)) {
      await resume.fill('https://example.com/resume');
    }
    await page.waitForTimeout(400);
    await page.waitForFunction(
      () => {
        const btn = Array.from(document.querySelectorAll('button'))
          .filter((b) => /Продолжить/.test(b.textContent || '') && b.getBoundingClientRect().width > 0)
          .pop();
        return !!btn && !btn.disabled;
      },
      { timeout: 15_000 },
    );
    await visibleButton(page, 'Продолжить').click();
  }

  // --- 5. Пароль входа ---
  const pwdLabel = page.locator('label:has-text("Пароль"):visible').first();
  await pwdLabel.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(500);
  await shot(
    page,
    '08-password',
    'Шаг «Пароль для входа»: задайте пароль и повторите его. Ключ подписи создаётся автоматически и хранится зашифрованным — для входа нужен только пароль.',
  );

  const pwd = page.locator('label:has-text("Пароль"):visible').first().locator('input').first();
  await pwd.fill(HARNESS_PASSWORD);
  await page.locator('label:has-text("Повторите пароль"):visible').first().locator('input').first().fill(HARNESS_PASSWORD);
  await page.waitForTimeout(300);
  await visibleButton(page, 'Продолжить').click();

  // --- 5. Проверка заявления и согласий ---
  await page.waitForSelector('text=Проверьте заявление', { timeout: 90_000 });
  await page.waitForSelector('.statement', { timeout: 90_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(800);
  await clearNotifications(page);
  await shot(
    page,
    '09-read-statement',
    'Шаг «Проверьте заявление»: платформа сформировала заявление на вступление с данными пайщика и кооператива; ниже — флажки согласия с документами и Уставом кооператива.',
  );

  // Отмечаем все видимые галочки текущего шага (динамические соглашения и Устав).
  await page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('.q-checkbox')).filter(
      (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0,
    );
    for (const box of boxes) {
      const native = box.querySelector('input[type=checkbox]');
      if (native && !native.checked) native.click();
    }
  });
  await page.waitForFunction(
    () => {
      const btn = Array.from(document.querySelectorAll('button')).find(
        (b) => /Продолжить/.test(b.textContent || '') && b.getBoundingClientRect().width > 0,
      );
      return !!btn && !btn.disabled;
    },
    { timeout: 15_000 },
  );
  await page.waitForTimeout(400);
  await visibleButton(page, 'Продолжить').click();

  // --- 6. Собственноручная подпись заявления ---
  await page.waitForSelector('text=Оставьте собственноручную подпись в рамке', { timeout: 30_000 });
  const canvas = page.locator('.signature-container canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(600);
  await shot(
    page,
    '10-sign-statement',
    'Шаг «Подпишите заявление»: оставьте собственноручную подпись мышью или пальцем в рамке — она будет объединена с электронной подписью.',
  );

  const box = await canvas.boundingBox();
  if (box) {
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(box.x + 60, cy - 20);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 30, { steps: 12 });
    await page.mouse.move(box.x + box.width - 60, cy - 20, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    await shot(
      page,
      '11-sign-statement-drawn',
      'Подпись нанесена на холст. Кнопка «Продолжить» подписывает заявление и документы регистрации электронной подписью и отправляет заявку.',
    );
  }

  await visibleButton(page, 'Продолжить').click();

  // --- 7. Оплата вступительного взноса ---
  await page.waitForSelector('text=Пожалуйста, совершите оплату', { timeout: 90_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(800);
  await clearNotifications(page);
  await shot(
    page,
    '12-pay-initial',
    'Шаг «Вступительный взнос»: заявление отправлено, платформа выставила счёт на вступительный и минимальный паевой взносы. Оплата — с банковского счёта вступающего пайщика (QR или реквизиты).',
  );
};
