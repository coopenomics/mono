/**
 * Учётные данные приложения из секрета узла (487-49): формула одна для
 * оркестратора и ядра. Значения ниже закреплены — смена формулы сделала бы
 * нечитаемыми секреты, уже записанные приложениями на узлах.
 */
import { AppSecrets } from './app-secrets';
import { appInboundToken, appOutboundToken, appSecretsKey } from './app-credentials';

describe('учётные данные приложения', () => {
  it('happy: значения закреплены — формула не меняется между выпусками', () => {
    expect(appSecretsKey('SECRET', '@voskhod/soviet-robot')).toBe('XHdcmP1QlPtsgtTqVfhfFT4FjMAHEZmTAnxtNov7Cl0=');
    expect(Buffer.from(appSecretsKey('SECRET', '@voskhod/soviet-robot'), 'base64')).toHaveLength(32);
    expect(appOutboundToken('s', '@a/x')).toMatch(/^apo_[0-9a-f]{64}$/);
    expect(appInboundToken('s', '@a/x')).toMatch(/^api_[0-9a-f]{64}$/);
  });

  it('break: ключ другого пакета секрет приложения не открывает', () => {
    const sealed = new AppSecrets(appSecretsKey('SECRET', '@voskhod/soviet-robot')).seal('5Kwif');
    expect(new AppSecrets(appSecretsKey('SECRET', '@voskhod/soviet-robot')).open(sealed)).toBe('5Kwif');
    expect(() => new AppSecrets(appSecretsKey('SECRET', '@voskhod/chatcoop')).open(sealed)).toThrow();
    expect(() => new AppSecrets(appSecretsKey('OTHER', '@voskhod/soviet-robot')).open(sealed)).toThrow();
  });

  it('side: токены входа и выхода у пакета различны', () => {
    expect(appOutboundToken('s', '@a/x')).not.toBe(appInboundToken('s', '@a/x'));
    expect(appOutboundToken('s', '@a/x')).not.toBe(appOutboundToken('s', '@a/y'));
  });
});
