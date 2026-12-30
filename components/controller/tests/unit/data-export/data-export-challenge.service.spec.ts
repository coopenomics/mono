import { DomainError } from '@coopenomics/extension-kit';
import {
  DataExportChallengeService,
  maskEmail,
} from '~/application/data-export/services/data-export-challenge.service';
import {
  DataExportChallengeMethod,
  DataExportSection,
  DataExportTableFormat,
} from '~/application/data-export/enums/data-export.enums';

function createMemoryRedis() {
  const store = new Map<string, string>();
  const redis = {
    publish: jest.fn(),
    subscribe: jest.fn(),
    hgetall: jest.fn(async () => null),
    setSingleUse: jest.fn(async (key: string, val: string) => {
      if (store.has(key)) return false;
      store.set(key, val);
      return true;
    }),
    consumeSingleUse: jest.fn(async (key: string) => {
      const val = store.get(key) ?? null;
      store.delete(key);
      return val;
    }),
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, val: string) => {
      store.set(key, val);
    }),
    setKeepTtl: jest.fn(async (key: string, val: string) => {
      if (!store.has(key)) return false;
      store.set(key, val);
      return true;
    }),
    ttl: jest.fn(async () => 500),
    del: jest.fn(async (...keys: string[]) => {
      for (const k of keys) store.delete(k);
    }),
    incrWithTtl: jest.fn(async (key: string) => {
      const next = Number(store.get(key) ?? '0') + 1;
      store.set(key, String(next));
      return next;
    }),
  };
  return Object.assign(redis, { store });
}

describe('DataExportChallengeService', () => {
  const baseInput = {
    sections: [DataExportSection.PARTICIPANTS, DataExportSection.DOCUMENTS],
    tableFormat: DataExportTableFormat.XLSX,
    includeDocumentFiles: true,
    includeAttachments: true,
    dateFrom: null,
    dateTo: null,
  };

  it('маскирует электронную почту корректно', () => {
    expect(maskEmail('chairman@coop.ru')).toBe('c***n@coop.ru');
    expect(maskEmail('ab@coop.ru')).toBe('a***@coop.ru');
    expect(maskEmail(null)).toBeNull();
  });

  it('выбирает TOTP в приоритете и не отправляет письмо, когда приложение-аутентификатор подключено', async () => {
    const redis = createMemoryRedis();
    const twoFactor = { isEnabled: jest.fn().mockResolvedValue(true), verify: jest.fn().mockResolvedValue(true) };
    const users = {
      findUserById: jest.fn().mockResolvedValue({
        id: 'u1',
        username: 'chair',
        email: 'chair@coop.ru',
        is_email_verified: true,
        subscriber_id: 'sub1',
      }),
    };
    const notifications = { notify: jest.fn() };

    const service = new DataExportChallengeService(redis as never, twoFactor, users as never, notifications as never);
    const issued = await service.createChallenge('u1', 'chair', baseInput);

    expect(issued.method).toBe(DataExportChallengeMethod.TOTP);
    expect(issued.cooldownSeconds).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();

    const state = await service.verifyAndConsume('u1', issued.challengeToken, '123456');
    expect(state.sections).toEqual([DataExportSection.PARTICIPANTS, DataExportSection.DOCUMENTS]);

    // Повторное использование того же challenge отклоняется (single-use)
    await expect(service.verifyAndConsume('u1', issued.challengeToken, '123456')).rejects.toThrow(DomainError);
  });

  it('использует EMAIL OTP, когда TOTP не подключён, и сжигает challenge после 5 неверных попыток', async () => {
    const redis = createMemoryRedis();
    const twoFactor = { isEnabled: jest.fn().mockResolvedValue(false), verify: jest.fn() };
    const users = {
      findUserById: jest.fn().mockResolvedValue({
        id: 'u2',
        username: 'chair',
        email: 'chair@coop.ru',
        is_email_verified: true,
        subscriber_id: 'sub2',
      }),
    };
    let sentCode = '';
    const notifications = {
      notify: jest.fn(async (arg: { payload: { code: string } }) => {
        sentCode = arg.payload.code;
      }),
    };

    const service = new DataExportChallengeService(redis as never, twoFactor, users as never, notifications as never);
    const issued = await service.createChallenge('u2', 'chair', baseInput);

    expect(issued.method).toBe(DataExportChallengeMethod.EMAIL);
    expect(issued.maskedEmail).toBe('c***r@coop.ru');
    expect(sentCode).toMatch(/^\d{6}$/);

    // Чужой пользователь не может подтвердить чужой challenge
    await expect(service.verifyAndConsume('other-user', issued.challengeToken, sentCode)).rejects.toMatchObject({
      code: 'DATA_EXPORT_CHALLENGE_FORBIDDEN',
    });

    // 4 неверных кода — INVALID_CODE, 5-й сжигает challenge
    const wrong = sentCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      await expect(service.verifyAndConsume('u2', issued.challengeToken, wrong)).rejects.toMatchObject({
        code: 'DATA_EXPORT_CHALLENGE_INVALID_CODE',
      });
    }
    await expect(service.verifyAndConsume('u2', issued.challengeToken, wrong)).rejects.toMatchObject({
      code: 'DATA_EXPORT_CHALLENGE_TOO_MANY_ATTEMPTS',
    });
    // Даже верный код после сжигания больше не принимается
    await expect(service.verifyAndConsume('u2', issued.challengeToken, sentCode)).rejects.toMatchObject({
      code: 'DATA_EXPORT_CHALLENGE_EXPIRED',
    });
  });

  it('отклоняет запуск (fail-closed), если нет ни TOTP, ни подтверждённой почты', async () => {
    const redis = createMemoryRedis();
    const twoFactor = { isEnabled: jest.fn().mockResolvedValue(false), verify: jest.fn() };
    const users = {
      findUserById: jest.fn().mockResolvedValue({
        id: 'u3',
        username: 'chair',
        email: 'chair@coop.ru',
        is_email_verified: false,
        subscriber_id: 'sub3',
      }),
    };
    const notifications = { notify: jest.fn() };

    const service = new DataExportChallengeService(redis as never, twoFactor, users as never, notifications as never);
    const availability = await service.resolveAvailability('u3');
    expect(availability.available).toBe(false);

    await expect(service.createChallenge('u3', 'chair', baseInput)).rejects.toMatchObject({
      code: 'DATA_EXPORT_VERIFICATION_UNAVAILABLE',
    });
  });

  it('соблюдает cooldown повторной отправки email-кода', async () => {
    const redis = createMemoryRedis();
    const twoFactor = { isEnabled: jest.fn().mockResolvedValue(false), verify: jest.fn() };
    const users = {
      findUserById: jest.fn().mockResolvedValue({
        id: 'u4',
        username: 'chair',
        email: 'chair@coop.ru',
        is_email_verified: true,
        subscriber_id: 'sub4',
      }),
    };
    const notifications = { notify: jest.fn().mockResolvedValue(undefined) };

    const service = new DataExportChallengeService(redis as never, twoFactor, users as never, notifications as never);
    const issued = await service.createChallenge('u4', 'chair', baseInput);

    // Сразу после отправки повтор блокируется cooldown-ключом
    await expect(service.resendEmailCode('u4', issued.challengeToken)).rejects.toMatchObject({
      code: 'DATA_EXPORT_CHALLENGE_RESEND_COOLDOWN',
    });

    // Снимаем cooldown — повторная отправка проходит
    redis.store.delete(`data_export:challenge:${issued.challengeToken}:resend`);
    const resent = await service.resendEmailCode('u4', issued.challengeToken);
    expect(resent.method).toBe(DataExportChallengeMethod.EMAIL);
    expect(notifications.notify).toHaveBeenCalledTimes(2);
  });
});
