/**
 * Потеря доступа из-за отсутствующего пользователя должна отвечать кодом
 * `AUTH_JWT_USER_NOT_FOUND` для любого формата `sub` (UUID и legacy MongoId):
 * клиент распознаёт по нему потерю доступа и забывает устройство. Ветка
 * legacy MongoId раньше отдавала 404 `USER_NOT_FOUND` через getUserByLegacyMongoId
 * — стол считал это обычной ошибкой и не выходил из цикла.
 */
import { resolveUserBySub } from '~/application/auth/utils/resolve-user-by-sub';

describe('resolveUserBySub — потеря доступа', () => {
  const legacyId = '507f1f77bcf86cd799439011';
  const uuid = '11111111-1111-4111-8111-111111111111';
  const member = { id: uuid, username: 'ant' };

  function setup(legacyUser: unknown = null, byId: unknown = null) {
    const userRepository = { findById: jest.fn(async () => byId) } as any;
    const userDomainService = { findUserByLegacyMongoId: jest.fn(async () => legacyUser) } as any;
    return { userRepository, userDomainService };
  }

  it('legacy MongoId найден — возвращается пайщик', async () => {
    const { userRepository, userDomainService } = setup(member);
    await expect(resolveUserBySub(legacyId, userRepository, userDomainService)).resolves.toBe(member);
    expect(userDomainService.findUserByLegacyMongoId).toHaveBeenCalledWith(legacyId);
  });

  it('legacy MongoId не найден — код потери доступа, а не 404', async () => {
    const { userRepository, userDomainService } = setup(null);
    await expect(resolveUserBySub(legacyId, userRepository, userDomainService)).rejects.toMatchObject({
      code: 'AUTH_JWT_USER_NOT_FOUND',
    });
  });

  it('UUID не найден — тот же код потери доступа', async () => {
    const { userRepository, userDomainService } = setup();
    await expect(resolveUserBySub(uuid, userRepository, userDomainService)).rejects.toMatchObject({
      code: 'AUTH_JWT_USER_NOT_FOUND',
    });
  });
});
