/**
 * Битая процентная последовательность в cookie `coop_session_binding` раньше
 * роняла `decodeURIComponent` исключением URIError (500) до проверки полей.
 * Теперь cookie считается отсутствующей, и вход отвечает обычным отказом о
 * недостающих полях.
 */
import { VerifyTimestampController } from '~/application/auth-v2/verify-timestamp/verify-timestamp.controller';

describe('VerifyTimestampController — чтение binding-cookie', () => {
  it('битый процент в cookie — отказ о недостающих полях, а не URIError', async () => {
    const verify = jest.fn();
    const controller = new VerifyTimestampController({ verify } as any);
    const req = { headers: { cookie: 'coop_session_binding=%E0%A4%A' } } as any;

    await expect(
      controller.verifyTimestamp({ signature: 'sig', timestamp: '2026-06-14T12:00:00.000Z' }, req, {} as any),
    ).rejects.toMatchObject({ code: 'AUTH_V2_VERIFY_TIMESTAMP_FIELDS_REQUIRED' });
    expect(verify).not.toHaveBeenCalled();
  });
});
