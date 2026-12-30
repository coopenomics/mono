import type { LoginFactorsService } from '../login-2fa/login-factors.service';
import type { TwoFactorService } from '../two-factor/two-factor.service';
import { AccountTwoFactorResetService } from './account-two-factor-reset.service';

function setup(reset: boolean) {
  const twoFactor = { resetByChairman: jest.fn(async () => reset) };
  const loginFactors = { onTotpUnenrolled: jest.fn(async () => undefined) };
  const service = new AccountTwoFactorResetService(
    twoFactor as unknown as TwoFactorService,
    loginFactors as unknown as LoginFactorsService,
  );
  return { service, twoFactor, loginFactors };
}

describe('AccountTwoFactorResetService', () => {
  it('снимает TOTP и гасит настройку «код при входе»', async () => {
    const { service, twoFactor, loginFactors } = setup(true);
    await expect(service.resetByChairman('u1', 'chief', '1.2.3.4', 'force_recovery')).resolves.toBe(true);
    expect(twoFactor.resetByChairman).toHaveBeenCalledWith('u1', 'chief', '1.2.3.4', 'force_recovery');
    expect(loginFactors.onTotpUnenrolled).toHaveBeenCalledWith('u1');
  });

  it('по умолчанию пишет причину chairman_reset', async () => {
    const { service, twoFactor } = setup(false);
    await expect(service.resetByChairman('u1', 'chief', null)).resolves.toBe(false);
    expect(twoFactor.resetByChairman).toHaveBeenCalledWith('u1', 'chief', null, 'chairman_reset');
  });

  it('если фактора не было — настройку не трогает', async () => {
    const { service, loginFactors } = setup(false);
    await service.resetByChairman('u1', 'chief', null);
    expect(loginFactors.onTotpUnenrolled).not.toHaveBeenCalled();
  });
});
