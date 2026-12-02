/**
 * Перешифровка секрета ядра для приложения каталога (487-49, решение
 * владельца 02.12.2026).
 *
 * Ключ подписи члена совета ядро хранит своим шифром. При выносе «Робота
 * совета» ядро отдаёт ключ приложению зашифрованным ключом приложения — тем,
 * что оркестратор выдаёт контейнеру (`APP_SECRETS_KEY`). Разойдись формулы
 * ключа у ядра и оркестратора — робот не открыл бы ни одного ключа.
 */
import { AppSecrets, appSecretsKey } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { SecretCipherInnercoopAdapter } from '~/infrastructure/innercoop/secret-cipher-innercoop.adapter';

const PKG = '@voskhod/soviet-robot';

describe('перешифровка секрета ядра для приложения', () => {
  const cipher = new SecretCipherInnercoopAdapter();

  it('happy: приложение открывает перешифрованный ключ своим ключом из секрета узла', () => {
    const sealed = cipher.resealForApp(cipher.encrypt('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'), PKG);
    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain('5KQwr');
    expect(new AppSecrets(appSecretsKey(config.server_secret, PKG)).open(sealed)).toBe('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3');
  });

  it('break: другое приложение перешифрованный ключ не открывает', () => {
    const sealed = cipher.resealForApp(cipher.encrypt('5Ksecret'), PKG);
    expect(() => new AppSecrets(appSecretsKey(config.server_secret, '@voskhod/chatcoop')).open(sealed)).toThrow();
  });

  it('break: строка не под шифром ядра — отказ, ничего не перешифровано', () => {
    expect(() => cipher.resealForApp('00:deadbeef', PKG)).toThrow();
  });
});
