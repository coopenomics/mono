/**
 * Старый refresh-токен гасится до выпуска новой пары. Два одновременных
 * обновления одним токеном раньше оба проходили проверку и оба выпускали сессию:
 * второе удаление возвращало null, но результат не проверялся. Теперь проигравший
 * получает отказ и новых токенов не выпускает.
 */
import { AuthInteractor } from '~/application/auth/interactors/auth.interactor';

const USER = { id: 'u1', username: 'ant' };

function make(deleted: unknown) {
  const tokenApplicationService = {
    verifyToken: jest.fn(async () => ({ userId: USER.id, type: 'refresh' })),
    findOneAndDelete: jest.fn(async () => deleted),
    generateAuthTokens: jest.fn(async () => ({ access: {}, refresh: {} })),
  } as any;
  const userDomainService = {
    findUserById: jest.fn(async () => USER),
    findUserByLegacyMongoId: jest.fn(async () => null),
  } as any;
  const accountDomainService = { getAccount: jest.fn(async () => ({ username: USER.username })) } as any;
  const interactor = new AuthInteractor(
    accountDomainService,
    {} as any,
    {} as any,
    tokenApplicationService,
    {} as any,
    userDomainService,
    {} as any,
    {} as any,
    {} as any,
  );
  return { interactor, tokenApplicationService };
}

describe('AuthInteractor.refresh — один refresh-токен, одна новая пара', () => {
  it('токен уже погашен другим запросом — отказ, новые токены не выпускаются', async () => {
    const { interactor, tokenApplicationService } = make(null);
    await expect(interactor.refresh({ refresh_token: 'old', access_token: 'acc' })).rejects.toMatchObject({
      code: 'AUTH_UPDATE_UNKNOWN_ERROR',
    });
    expect(tokenApplicationService.generateAuthTokens).not.toHaveBeenCalled();
  });

  it('токен погашен этим запросом — выпускается новая пара', async () => {
    const { interactor, tokenApplicationService } = make({ id: 'sess-1', userId: USER.id });
    await expect(interactor.refresh({ refresh_token: 'old', access_token: 'acc' })).resolves.toMatchObject({
      tokens: { access: {}, refresh: {} },
    });
    expect(tokenApplicationService.generateAuthTokens).toHaveBeenCalledWith(USER.id);
  });
});
