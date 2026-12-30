import { Injectable } from '@nestjs/common';
import { TwoFactorService, type TotpResetReason } from '../two-factor/two-factor.service';
import { LoginFactorsService } from '../login-2fa/login-factors.service';

/**
 * Снять приложение-аутентификатор у пайщика от имени председателя: удалить секрет
 * TOTP и погасить настройку «спрашивать код при входе». Один путь для ручного сброса
 * из реестра и принудительного восстановления доступа (телефон мог быть утрачен).
 */
@Injectable()
export class AccountTwoFactorResetService {
  constructor(
    private readonly twoFactor: TwoFactorService,
    private readonly loginFactors: LoginFactorsService,
  ) {}

  async resetByChairman(
    subjectId: string,
    chairmanUsername: string,
    ip: string | null,
    reason: TotpResetReason = 'chairman_reset',
  ): Promise<boolean> {
    const reset = await this.twoFactor.resetByChairman(subjectId, chairmanUsername, ip, reason);
    if (reset) await this.loginFactors.onTotpUnenrolled(subjectId);
    return reset;
  }
}
