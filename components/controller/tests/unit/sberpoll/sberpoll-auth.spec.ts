import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SberEnvironment, SberpollCertificateAlertLevel } from '../../../src/extensions/sberpoll/domain/enums/sberpoll.enums';
import {
  CLIENT_SECRET_ROTATION_DAYS,
  SberAuthService,
  buildSberReadOnlyOAuthUrl,
  getCertificateAlertLevel,
  hasForbiddenWriteScopes,
  parseP12InMemory,
} from '../../../src/extensions/sberpoll/infrastructure/sber/sber-auth.service';
import {
  getSberBaseUrl,
  sanitizeSberSecretText,
} from '../../../src/extensions/sberpoll/infrastructure/sber/sber-mtls-http.client';

function generateSelfSignedP12(passphrase: string, days = 90): Buffer {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sberpoll-test-'));
  try {
    const keyPath = path.join(tmpDir, 'client.key');
    const crtPath = path.join(tmpDir, 'client.crt');
    const p12Path = path.join(tmpDir, 'client.p12');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        crtPath,
        '-days',
        String(days),
        '-subj',
        '/CN=sberpoll-test-client',
      ],
      { stdio: 'pipe' }
    );
    execFileSync(
      'openssl',
      [
        'pkcs12',
        '-export',
        '-out',
        p12Path,
        '-inkey',
        keyPath,
        '-in',
        crtPath,
        '-passout',
        `pass:${passphrase}`,
      ],
      { stdio: 'pipe' }
    );
    return fs.readFileSync(p12Path);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('sberpoll авторизация, .p12, шифрование и ротация ключей', () => {
  it('обнаруживает запрещённые write-права и пропускает read-only scope', () => {
    expect(hasForbiddenWriteScopes('openid GET_STATEMENT_ACCOUNT')).toBe(false);
    expect(hasForbiddenWriteScopes('openid GET_STATEMENT_ACCOUNT GET_STATEMENT_TRANSACTION')).toBe(false);
    expect(hasForbiddenWriteScopes('openid GET_STATEMENT_ACCOUNT PAY_DOC_RU')).toBe(true);
    expect(hasForbiddenWriteScopes('PAY_DOC_CUR')).toBe(true);
    expect(hasForbiddenWriteScopes('payroll')).toBe(true);
    expect(hasForbiddenWriteScopes('BUSINESS_CARDS_TRANSFER')).toBe(true);
  });

  it('строит OAuth2 URL строго с read-only scope и верными хостами контуров', () => {
    const prodUrl = buildSberReadOnlyOAuthUrl({
      env: SberEnvironment.PRODUCTION,
      clientId: 'coop-client',
      redirectUri: 'https://coop.example/callback',
      oauthState: 'st-1',
    });
    expect(prodUrl).toContain('https://sbi.sberbank.ru:9443/ic/sso/api/v2/oauth/authorize');
    expect(prodUrl).toContain('scope=openid+GET_STATEMENT_ACCOUNT');
    expect(prodUrl).toContain('prompt=login');
    expect(prodUrl).not.toContain('PAY_DOC_RU');

    const sandboxUrl = buildSberReadOnlyOAuthUrl({
      env: SberEnvironment.SANDBOX,
      clientId: 'coop-client',
      redirectUri: 'https://coop.example/callback',
      oauthState: 'st-2',
    });
    expect(sandboxUrl).toContain('https://edupir.testsbi.sberbank.ru:9443/ic/sso/api/v1/oauth/authorize');
    expect(getSberBaseUrl(SberEnvironment.PRODUCTION)).toBe('https://fintech.sberbank.ru:9443');
    expect(getSberBaseUrl(SberEnvironment.SANDBOX)).toBe('https://iftfintech.testsbi.sberbank.ru:9443');
  });

  it('вычисляет уровни предупреждения срока действия .p12 (30д, 7д, просрочен)', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(getCertificateAlertLevel(null, now)).toBe(SberpollCertificateAlertLevel.MISSING);
    expect(getCertificateAlertLevel(new Date('2026-11-30T00:00:00Z'), now)).toBe(
      SberpollCertificateAlertLevel.EXPIRED
    );
    expect(getCertificateAlertLevel(new Date('2026-12-05T00:00:00Z'), now)).toBe(
      SberpollCertificateAlertLevel.EXPIRING_7D
    );
    expect(getCertificateAlertLevel(new Date('2026-12-20T00:00:00Z'), now)).toBe(
      SberpollCertificateAlertLevel.EXPIRING_30D
    );
    expect(getCertificateAlertLevel(new Date('2027-06-01T00:00:00Z'), now)).toBe(
      SberpollCertificateAlertLevel.NONE
    );
  });

  it('санитизирует секреты и токены в тексте ошибок и логов', () => {
    const raw =
      'Authorization: Bearer secretToken123 client_secret=abc999 {"refresh_token":"ref777","passphrase":"p12"}';
    const safe = sanitizeSberSecretText(raw);
    expect(safe).not.toContain('secretToken123');
    expect(safe).not.toContain('abc999');
    expect(safe).not.toContain('ref777');
    expect(safe).not.toContain('"p12"');
    expect(safe).toContain('[REDACTED]');
  });

  it('валидирует реальный .p12 в памяти и отклоняет неверный пароль', () => {
    const pfx = generateSelfSignedP12('StrongPass123!', 60);
    const parsed = parseP12InMemory(pfx, 'StrongPass123!');
    expect(parsed.subjectCn).toBe('sberpoll-test-client');
    expect(parsed.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(parsed.sha256).toHaveLength(64);

    expect(() => parseP12InMemory(pfx, 'WrongPassword')).toThrow();
    expect(() => parseP12InMemory(Buffer.from('broken'), 'StrongPass123!')).toThrow();
  });

  it('шифрует секреты при сохранении и автоматически обновляет access_token и client_secret на 30-й день', async () => {
    const pfx = generateSelfSignedP12('Pass123!', 90);
    const dbState: { record: Record<string, any> | null } = { record: null };

    const fakeStore = {
      findOne: jest.fn(async () => dbState.record),
      save: jest.fn(async (patch: Record<string, any>) => {
        dbState.record = { ...(dbState.record ?? {}), ...patch, id: dbState.record?.id ?? 'cred-1' };
        return dbState.record;
      }),
    };

    const repository = {
      findCredentials: jest.fn(async () => dbState.record),
      saveCredentials: jest.fn(async (patch: Record<string, any>) => fakeStore.save(patch)),
      withAuthLock: jest.fn(async (_coop: string, work: (store: any) => Promise<any>) => work(fakeStore)),
    };

    const httpClient = {
      destroyCachedAgent: jest.fn(),
      request: jest.fn(async (opts: { path: string }) => {
        if (opts.path === '/ic/sso/api/v2/oauth/token') {
          return {
            status: 200,
            data: {
              access_token: 'new-access-token',
              refresh_token: 'new-refresh-token',
              expires_in: 3600,
              scope: 'openid GET_STATEMENT_ACCOUNT',
            },
          };
        }
        if (opts.path === '/v1/change-client-secret') {
          return {
            status: 200,
            data: { client_secret: 'rotated-secret-42' },
          };
        }
        throw new Error(`Unexpected path ${opts.path}`);
      }),
    };

    const cipher = {
      encrypt: jest.fn((plain: string) => `CIPHER(${plain})`),
      decrypt: jest.fn((ct: string) => ct.replace(/^CIPHER\((.*)\)$/, '$1')),
      resealForApp: jest.fn((ct: string) => ct),
    };

    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
    };

    const authService = new SberAuthService(
      repository as any,
      httpClient as any,
      cipher as any,
      logger as any
    );

    // 1. Невалидный расчётный счёт отклоняется
    await expect(
      authService.configureCredentials({
        env: SberEnvironment.SANDBOX,
        accountNumber: '12345',
      })
    ).rejects.toThrow();

    // 2. Сохраняем учётные данные и проверяем шифрование
    await authService.configureCredentials({
      env: SberEnvironment.SANDBOX,
      accountNumber: '40703810000000000001',
      clientId: 'client-1',
      clientSecret: 'secret-1',
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      tokenScope: 'openid GET_STATEMENT_ACCOUNT PAY_DOC_RU',
    });

    expect(dbState.record?.sber_client_secret_enc).toBe('enc:CIPHER(secret-1)');
    expect(dbState.record?.sber_has_excessive_scopes).toBe(true);

    // 3. Загружаем .p12 — сбрасывается кэш агента
    await authService.uploadCertificate(pfx.toString('base64'), 'Pass123!');
    expect(httpClient.destroyCachedAgent).toHaveBeenCalledTimes(1);

    // 4. Имитируем просроченный access_token и 31 день с прошлой ротации client_secret
    dbState.record!.sber_access_token_expires_at = new Date(Date.now() - 10_000);
    dbState.record!.sber_client_secret_rotated_at = new Date(
      Date.now() - (CLIENT_SECRET_ROTATION_DAYS + 1) * 24 * 60 * 60 * 1000
    );

    const session = await authService.getValidSession();
    expect(session.accessToken).toBe('new-access-token');
    expect(dbState.record?.sber_refresh_token_enc).toBe('enc:CIPHER(new-refresh-token)');
    expect(dbState.record?.sber_client_secret_enc).toBe('enc:CIPHER(rotated-secret-42)');
    expect(dbState.record?.sber_has_excessive_scopes).toBe(false);
    expect(repository.withAuthLock).toHaveBeenCalledTimes(4);
  });

  it('формирует защищённую OAuth2-ссылку СберБизнес ID и обменивает code на токены с проверкой state', async () => {
    const pfx = generateSelfSignedP12('OAuthPass!', 90);
    const dbState: { record: Record<string, any> | null } = { record: null };

    const fakeStore = {
      findOne: jest.fn(async () => dbState.record),
      save: jest.fn(async (patch: Record<string, any>) => {
        dbState.record = { ...(dbState.record ?? {}), ...patch, id: dbState.record?.id ?? 'cred-oauth' };
        return dbState.record;
      }),
    };

    const repository = {
      findCredentials: jest.fn(async () => dbState.record),
      saveCredentials: jest.fn(async (patch: Record<string, any>) => fakeStore.save(patch)),
      withAuthLock: jest.fn(async (_coop: string, work: (store: any) => Promise<any>) => work(fakeStore)),
    };

    const httpClient = {
      destroyCachedAgent: jest.fn(),
      request: jest.fn(async (opts: { path: string; data: string }) => {
        expect(opts.path).toBe('/ic/sso/api/v2/oauth/token');
        expect(opts.data).toContain('grant_type=authorization_code');
        expect(opts.data).toContain('code=auth-code-123');
        return {
          status: 200,
          data: {
            access_token: 'oauth-access-token',
            refresh_token: 'oauth-refresh-token',
            expires_in: 3600,
            scope: 'openid GET_STATEMENT_ACCOUNT',
          },
        };
      }),
    };

    const cipher = {
      encrypt: jest.fn((plain: string) => `CIPHER(${plain})`),
      decrypt: jest.fn((ct: string) => {
        if (!ct.startsWith('CIPHER(') || !ct.endsWith(')')) {
          throw new Error('bad ciphertext');
        }
        return ct.slice('CIPHER('.length, -1);
      }),
      resealForApp: jest.fn((ct: string) => ct),
    };

    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
    };

    const authService = new SberAuthService(
      repository as any,
      httpClient as any,
      cipher as any,
      logger as any
    );

    const redirectUri = 'https://coop.example/voskhod/sberpoll/oauth-callback';

    // До сохранения ключей и .p12 ссылка входа не выдаётся
    await expect(authService.createOAuthAuthorizeUrl(redirectUri)).rejects.toThrow();

    await authService.configureCredentials({
      env: SberEnvironment.PRODUCTION,
      accountNumber: '40703810000000000001',
      clientId: 'oauth-client-id',
      clientSecret: 'oauth-client-secret',
    });
    await authService.uploadCertificate(pfx.toString('base64'), 'OAuthPass!');

    const { authorizeUrl } = await authService.createOAuthAuthorizeUrl(redirectUri);
    const parsedUrl = new URL(authorizeUrl);
    expect(parsedUrl.origin).toBe('https://sbi.sberbank.ru:9443');
    expect(parsedUrl.searchParams.get('client_id')).toBe('oauth-client-id');
    expect(parsedUrl.searchParams.get('scope')).toBe('openid GET_STATEMENT_ACCOUNT');
    const returnedState = parsedUrl.searchParams.get('state') || '';
    expect(returnedState.length).toBeGreaterThan(10);

    // Поддельный state отклоняется
    await expect(
      authService.completeOAuthAuthorization({
        code: 'auth-code-123',
        oauthState: 'tampered-state',
        redirectUri,
      })
    ).rejects.toThrow();

    // Корректный state и code успешно обмениваются на токены
    const saved = await authService.completeOAuthAuthorization({
      code: 'auth-code-123',
      oauthState: returnedState,
      redirectUri,
    });
    expect(saved.sber_access_token_enc).toBe('enc:CIPHER(oauth-access-token)');
    expect(saved.sber_refresh_token_enc).toBe('enc:CIPHER(oauth-refresh-token)');
    expect(saved.sber_token_scope).toBe('openid GET_STATEMENT_ACCOUNT');
    expect(saved.sber_has_excessive_scopes).toBe(false);

    // Повторное использование того же state (replay) отклоняется
    await expect(
      authService.completeOAuthAuthorization({
        code: 'auth-code-123',
        oauthState: returnedState,
        redirectUri,
      })
    ).rejects.toThrow();

    // HTTP redirectUri в промышленном контуре отклоняется
    await expect(
      authService.createOAuthAuthorizeUrl('http://coop.example/voskhod/sberpoll/oauth-callback')
    ).rejects.toThrow();

    // Смена контура сбрасывает устаревшие токены, ключи и сертификат .p12 прежнего контура
    const switched = await authService.configureCredentials({
      env: SberEnvironment.SANDBOX,
      accountNumber: '40703810000000000001',
    });
    expect(switched.sber_access_token_enc).toBeNull();
    expect(switched.sber_refresh_token_enc).toBeNull();
    expect(switched.sber_client_id_enc).toBeNull();
    expect(switched.sber_p12_enc).toBeNull();
    expect(httpClient.destroyCachedAgent).toHaveBeenCalledTimes(2);
  });
});
