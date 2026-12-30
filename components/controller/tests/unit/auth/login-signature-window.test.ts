/**
 * Вход по подписи принимает метку времени только в окне ±30 секунд от времени
 * цепи. До 30.12.2026 проверялась лишь одна сторона: будущая метка (или строка,
 * из которой не получается дата) проходила проверку всегда — подписанный запрос
 * оставался пригодным для повтора неограниченно долго.
 */
import { Bytes, Checksum256, PrivateKey } from '@wharfkit/antelope';
import { AuthDomainService } from '~/domain/auth/services/auth-domain.service';

function sign(privateKey: PrivateKey, now: string): string {
  return privateKey.signDigest(Checksum256.hash(Bytes.fromString(now, 'utf8'))).toString();
}

describe('AuthDomainService — окно свежести подписи', () => {
  const privateKey = PrivateKey.generate('K1');
  const chainTime = '2026-06-14T12:00:00.000Z';

  function make() {
    const blockchainPort = {
      getInfo: jest.fn(async () => ({ head_block_time: chainTime })),
      getAccount: jest.fn(),
      hasActiveKey: jest.fn(),
    } as any;
    const user = {
      username: 'candidate',
      email: 'c@example.com',
      is_registered: false,
      public_key: privateKey.toPublic().toString(),
    };
    const userDomainService = { getUserByEmail: jest.fn(async () => user) } as any;
    const service = new AuthDomainService(blockchainPort, {} as any, userDomainService);
    return { service, user, blockchainPort };
  }

  it('метка в пределах окна (в том числе немного впереди цепи) — вход проходит', async () => {
    const { service, user } = make();
    const now = '2026-06-14T12:00:20.000Z';
    await expect(service.loginUserWithSignature(user.email, now, sign(privateKey, now))).resolves.toBe(user);
  });

  it('будущая метка за пределами окна — отказ', async () => {
    const { service, user } = make();
    const now = '2026-06-14T12:01:00.000Z';
    await expect(service.loginUserWithSignature(user.email, now, sign(privateKey, now))).rejects.toMatchObject({
      code: 'AUTH_SIGNATURE_TIME_DRIFT_TOO_LARGE',
    });
  });

  it('прошлая метка за пределами окна — отказ', async () => {
    const { service, user } = make();
    const now = '2026-06-14T11:59:00.000Z';
    await expect(service.loginUserWithSignature(user.email, now, sign(privateKey, now))).rejects.toMatchObject({
      code: 'AUTH_SIGNATURE_TIME_DRIFT_TOO_LARGE',
    });
  });

  it('метка не разбирается как дата — отказ, а не пропуск проверки', async () => {
    const { service, user } = make();
    const now = 'not-a-date';
    await expect(service.loginUserWithSignature(user.email, now, sign(privateKey, now))).rejects.toMatchObject({
      code: 'AUTH_SIGNATURE_TIME_DRIFT_TOO_LARGE',
    });
  });

  it('неразборчивая подпись — отказ в доступе, а не сбой сервера', async () => {
    const { service, user } = make();
    await expect(service.loginUserWithSignature(user.email, chainTime, 'not-a-signature')).rejects.toMatchObject({
      code: 'AUTH_INVALID_PRIVATE_KEY',
    });
  });
});
