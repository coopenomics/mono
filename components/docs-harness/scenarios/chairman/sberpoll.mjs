// Сценарий: «Робот Сбер-платежей» (sberpoll) — встроенное расширение приёма
// входящих взносов по выписке расчётного счёта в Сбере.
//
// Стенд CI без реального доступа к Sber API, поэтому маска первичного
// подключения снимается по шагам мастера (счёт, Redirect URI, ключи, .p12,
// вход через СберБизнес ID). Для кадров подключённого робота и реестра
// автоплатежей в тестовой базе стенда создаются тестовые учётные данные и
// несопоставленные поступления: сам робот без банка эти строки не получит.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { env, HARNESS_ROOT, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import { harnessPorts } from '../../lib/fixtures.mjs';
import { TOKENS_FILE } from '../../lib/tokens.mjs';

export const meta = {
  mode: 'docs',
  feature: 'chairman.sberpoll',
  title: 'Робот Сбер-платежей',
  docPath: 'new/chairman/sberpoll.md',
  assetsDir: 'assets/new/chairman/sberpoll',
  role: 'chairman',
};

const SB = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/sberpoll/${p}`;

function makeGql(token) {
  const url = `http://127.0.0.1:${harnessPorts().controller}/v1/graphql`;
  return async (query, variables) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
    });
    const payload = await res.json();
    if (payload.errors?.length) {
      throw new Error(payload.errors.map((e) => e.message).join('; '));
    }
    return payload.data;
  };
}

function generateP12(dir) {
  const key = path.join(dir, 'client.key');
  const crt = path.join(dir, 'client.crt');
  const p12 = path.join(dir, 'client.p12');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '90', '-subj', '/CN=voskhod-doc-test'],
    { stdio: 'pipe' },
  );
  execFileSync(
    'openssl',
    ['pkcs12', '-export', '-out', p12, '-inkey', key, '-in', crt, '-passout', 'pass:DocTest2026!'],
    { stdio: 'pipe' },
  );
  return p12;
}

function seedUnmatched(accountNumber) {
  const container = process.env.APP_DB_CONTAINER || 'blackbox-postgres-1';
  const sql = `
    INSERT INTO sberpoll_unmatched_transactions
      (operation_id, account_number, transaction_date, amount, currency, payer_inn, payer_name,
       payment_purpose, extracted_marker, reason_code, status, resolved_by, resolved_at, created_at)
    VALUES
      ('doc-sberpoll-001', '${accountNumber}', now() - interval '2 hours', 3000.00, 'RUB', '7707083893',
       'ООО «Ромашка»', 'Оплата по договору поставки № 17 без номера платежа', NULL,
       'NO_MARKER', 'OPEN', NULL, NULL, now() - interval '2 hours'),
      ('doc-sberpoll-002', '${accountNumber}', now() - interval '1 hour', 2500.00, 'RUB', '500100732259',
       'Петров Иван Сергеевич', 'Платёж №doc777 — паевой взнос по соглашению о ЦПП «Цифровой Кошелёк»', 'doc777',
       'AMOUNT_MISMATCH', 'OPEN', NULL, NULL, now() - interval '1 hour'),
      ('doc-sberpoll-003', '${accountNumber}', now() - interval '3 hours', 500.00, 'RUB', '500100732260',
       'Сидорова Анна Павловна', 'Членский взнос за декабрь', NULL,
       'NO_MARKER', 'RESOLVED', 'ant', now() - interval '30 minutes', now() - interval '3 hours')
    ON CONFLICT (operation_id) DO NOTHING;
  `;
  const r = spawnSync(
    'docker',
    ['exec', container, 'psql', '-U', 'postgres', '-d', 'voskhod', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) {
    throw new Error(`не удалось подготовить тестовые поступления sberpoll: ${r.stderr || r.stdout}`);
  }
}

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  const tokens = JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
  const gql = makeGql(tokens.ant.access);

  // Расширение должно быть установлено и включено: на стенде оно может быть
  // выключено. Включаем через штатную мутацию, чтобы не зависеть от порядка
  // сценариев сюиты.
  const EXT_FIELDS = 'name is_installed enabled is_available config';
  const { getExtensions } = await gql(
    `query($d: GetExtensionsInput!){ getExtensions(data: $d){ ${EXT_FIELDS} } }`,
    { d: { name: 'sberpoll' } },
  );
  const ext = getExtensions?.find((e) => e.name === 'sberpoll');
  expect(ext, 'расширение sberpoll не найдено в реестре').toBeTruthy();
  if (!ext.is_installed) {
    await gql(
      `mutation($d: ExtensionInput!){ installExtension(data: $d){ ${EXT_FIELDS} } }`,
      { d: { name: 'sberpoll', enabled: true, config: ext.config ?? {} } },
    );
  } else if (!ext.enabled) {
    await gql(
      `mutation($d: ExtensionInput!){ updateExtension(data: $d){ ${EXT_FIELDS} } }`,
      { d: { name: 'sberpoll', enabled: true, config: ext.config ?? {} } },
    );
  }

  await openPage(page, SB('settings'), null);
  await page.waitForSelector('.sberpoll-wizard', { timeout: 60000 });
  await page.waitForTimeout(1200);

  // Шаг 1: расчётный счёт кооператива (20 цифр). Если реквизиты кооператива
  // уже подставили счёт — оставляем его, иначе заполняем тестовый.
  const accountInput = page.locator('.sberpoll-step input').first();
  await expect(accountInput, 'нет поля расчётного счёта в мастере подключения').toBeVisible({ timeout: 15000 });
  let accountNumber = (await accountInput.inputValue()).trim();
  if (!/^\d{20}$/.test(accountNumber)) {
    accountNumber = '40703810000000000000';
    await accountInput.fill(accountNumber);
    await page.waitForTimeout(250);
  }
  await shot(
    page,
    '01-account',
    'Мастер подключения робота Сбер-платежей, шаг 1: расчётный счёт кооператива в Сбере. Робот запрашивает только чтение входящей выписки по этому счёту; права на переводы и списания не запрашиваются.',
    {
      expect: async (p) => {
        await expect(p.locator('button:has-text("Далее: СберБизнес и Redirect URI")')).toBeVisible({ timeout: 15000 });
      },
    },
  );

  await page.locator('button:has-text("Далее: СберБизнес и Redirect URI")').click();
  await page.waitForSelector('text=Redirect URI для карточки Sber API', { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 140);
  await page.waitForTimeout(300);
  await shot(
    page,
    '02-sber-api',
    'Шаг 2: подключение набора Sber API «Company» в СберБизнесе. Ссылка «Открыть СберБизнес» ведёт в личный кабинет, а готовый Redirect URI копируется из блока и вставляется в карточку промышленного сервиса.',
  );

  await page.locator('button:has-text("Далее: ключи приложения")').click();
  await page.waitForSelector('text=Client ID', { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 160);
  await page.waitForTimeout(300);
  await shot(
    page,
    '03-keys',
    'Шаг 3: ключи приложения Sber API — числовой Client_id и Client_secret из карточки сервиса. Секрет показывается только при вводе, на сервере хранится в зашифрованном виде и в API не возвращается.',
  );

  await page.locator('.sberpoll-row').filter({ hasText: 'Client ID' }).locator('input').first().fill('doc-test-client-id');
  await page.locator('.sberpoll-row').filter({ hasText: 'Client Secret' }).locator('input').first().fill('doc-test-client-secret');
  await page.locator('button:has-text("Сохранить ключи и перейти к сертификату")').click();
  await page.waitForSelector('text=Клиентский сертификат .p12', { timeout: 30000 });
  await page.waitForTimeout(800);
  await shot(
    page,
    '04-certificate',
    'Шаг 4: клиентский сертификат .p12 для mTLS из блока «Сертификаты шифрования» СберБизнеса и пароль контейнера. Сертификат расшифровывается только в оперативной памяти; срок действия отслеживается с предупреждениями за 30 и 7 дней.',
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sberpoll-doc-'));
  try {
    const p12 = generateP12(tmpDir);
    await page.locator('input.sberpoll-hidden-file').setInputFiles(p12);
    await page.locator('.sberpoll-row').filter({ hasText: 'Пароль сертификата' }).locator('input').first().fill('DocTest2026!');
    await page.waitForTimeout(500);
    const saveCert = page.locator('button:has-text("Сохранить сертификат и перейти ко входу")');
    await expect(saveCert, 'кнопка сохранения сертификата не появилась').toBeVisible({ timeout: 15000 });
    await saveCert.click();
    await page.waitForSelector('text=Войти по СберБизнес ID', { timeout: 30000 });
    await page.waitForTimeout(800);
    await shot(
      page,
      '05-oauth',
      'Шаг 5: вход через СберБизнес ID. Робот запрашивает единственное право openid GET_STATEMENT_ACCOUNT — чтение выписки; после подтверждения банк возвращает в кабинет, а токены сохраняются в зашифрованном виде и продлеваются автоматически.',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Стенд CI не проходит настоящий вход в СберБизнес ID. Для кадров
  // подключённого экрана и реестра автоплатежей сохраняем тестовые токены
  // штатной мутацией (она же помечает подключение завершённым).
  await gql(
    `mutation($d: SberpollConfigureCredentialsInput!){
      sberpollConfigureCredentials(data: $d){ configured hasAccessToken hasRefreshToken tokenScope }
    }`,
    {
      d: {
        accountNumber,
        accessToken: 'doc-test-access-token',
        refreshToken: 'doc-test-refresh-token',
        tokenScope: 'openid GET_STATEMENT_ACCOUNT',
      },
    },
  );
  seedUnmatched(accountNumber);

  await openPage(page, SB('settings'), 'Выписка и проверка работы');
  await page.waitForSelector('text=Выписка и проверка работы', { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(
    page,
    '06-settings',
    'Настройки подключения после завершения мастера: карточки состояния (Sber API подключено с правом только чтения выписки, срок действия сертификата .p12, последняя синхронизация, поступления к разбору), итоги последней выписки и ручная сверка за дату, права токена, проверка соединения, интервал опроса и замена ключей.',
  );

  await openPage(page, SB('payments'), 'Реестр автоплатежей');
  await page.waitForSelector('text=Реестр автоплатежей', { timeout: 30000 });
  await page.waitForSelector('text=Петров Иван Сергеевич', { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await shot(
    page,
    '07-payments',
    'Реестр автоплатежей: вкладки «Открыто», «Разобрано», «Проигнорировано» и «Все»; в таблице — плательщик с ИНН и датой операции, назначение платежа с распознанным маркером, сумма, причина ручного разбора и статус. Кнопка «Синхронизировать выписку» запускает внеочередной запрос к банку.',
  );

  const openRow = page.locator('tbody tr').filter({ hasText: 'Петров Иван Сергеевич' }).first();
  await expect(openRow, 'в реестре нет открытого поступления').toBeVisible({ timeout: 15000 });
  await openRow.click();
  await page.waitForSelector('.details-drawer', { timeout: 15000 });
  await page.waitForTimeout(900);
  await shot(
    page,
    '08-payment-drawer',
    'Правая панель поступления: статус, дата и сумма, ID банковской операции, плательщик с ИНН, счёт получателя, распознанный маркер и полное назначение платежа. Для открытого поступления кассир или председатель привязывает его к ожидающему входящему платежу по хэшу либо игнорирует, не зачисляя деньги.',
  );
};
