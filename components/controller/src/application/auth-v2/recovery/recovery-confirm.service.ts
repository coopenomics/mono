import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuthV2Error, AuthV2ErrorCode } from '~/domain/auth-v2/errors/auth-v2.error';
import { RECOVERY_TOKEN_STORE } from '~/domain/auth-v2/ports/recovery-token-store.port';
import type { IRecoveryTokenStore } from '~/domain/auth-v2/ports/recovery-token-store.port';
import { TWO_FACTOR_VERIFIER } from '~/domain/auth-v2/ports/two-factor.port';
import type { ITwoFactorVerifier } from '~/domain/auth-v2/ports/two-factor.port';
import { RECOVERY_FINALIZATION_PORT } from '~/domain/auth-v2/ports/recovery-finalization.port';
import type { IRecoveryFinalization } from '~/domain/auth-v2/ports/recovery-finalization.port';
import type { EncryptedVaultBlob } from '~/domain/auth-v2/vault/vault.types';
import { AuditService } from '../audit/audit.service';
import { passwordPolicyErrors } from '../password-policy';
import { t } from '~/i18n';

/** Вход confirm: токен magic-link + второй фактор (TOTP) + новый ключевой материал. */
export interface RecoveryConfirmInput {
  token: string;
  /** TOTP-код из приложения-аутентификатора (второй канал, Story 3.6). Не нужен, если 2FA не подключён. */
  code?: string;
  /** Новый публичный ключ пайщика — для COOPOS updateauth (финализация Story 3.3). */
  newPublicKey: string;
  /** Новый зашифрованный vault-блоб (собран на клиенте под новым паролем). */
  vaultBlob: EncryptedVaultBlob;
  /** Новый пароль — для authentik. Только в памяти запроса, не сохраняется. */
  newPassword: string;
}

/**
 * Двухканальное подтверждение восстановления доступа (CoopID, Story 3.2).
 *
 * Решение владельца (2026-06-10): второй канал = TOTP (Story 3.6), пароль на
 * финальном шаге и не хранится. Поэтому recovery статeless — единственное
 * хранимое состояние — короткоживущий magic-link токен (Story 3.1).
 *
 * Порядок: `peek` токена (без потребления — неверный TOTP не сжигает ссылку) →
 * проверка второго фактора → атомарный `consume` (claim перед финализацией,
 * защита от двойного использования) → передача материала в порт финализации
 * (`RECOVERY_FINALIZATION_PORT`, ротация ключа = сейм Story 3.3) → audit.
 */
@Injectable()
export class RecoveryConfirmService {
  private readonly logger = new Logger(RecoveryConfirmService.name);

  constructor(
    @Inject(RECOVERY_TOKEN_STORE) private readonly tokenStore: IRecoveryTokenStore,
    @Inject(TWO_FACTOR_VERIFIER) private readonly twoFactor: ITwoFactorVerifier,
    @Inject(RECOVERY_FINALIZATION_PORT) private readonly finalization: IRecoveryFinalization,
    private readonly audit: AuditService,
  ) {}

  /**
   * Подтвердить смену ключа: проверить оба канала и запустить финализацию.
   *
   * Возвращает `{ username }` пайщика, резолвнутый из recovery-токена. Клиент
   * шифрует новый vault ещё ДО этого вызова (одним запросом несёт блоб в теле),
   * поэтому account на тот момент ему неизвестен и в AAD не закладывается; зато
   * для повторного входа после смены ключа (скачать блоб по account, расшифровать)
   * username нужен — его и отдаём здесь, без отдельного whoami-by-token эндпоинта.
   */
  async confirm(input: RecoveryConfirmInput, ip: string | null): Promise<{ username: string }> {
    // 0. Парольная политика — ДО потребления токена: слабый пароль не сжигает ссылку.
    const policyErrors = passwordPolicyErrors(input.newPassword ?? '');
    if (policyErrors.length > 0)
      throw new AuthV2Error(AuthV2ErrorCode.WeakPassword, t('authV2.recoveryConfirmService.weakPasswordMessage', { reasons: policyErrors.join(', ').toLowerCase() }));

    // 1. Неразрушающее чтение: кому принадлежит токен (без потребления).
    const payload = await this.tokenStore.peek(input.token);
    if (!payload) throw this.invalidToken();

    // 2. Второй фактор — только если пайщик его подключал и это не force-recovery.
    const secondFactor = await this.checkSecondFactor(payload, input.code);

    // 3. Claim токена (атомарный single-use) — только после успешной проверки.
    //    Если параллельный confirm уже потребил — null → токен невалиден.
    const claimed = await this.tokenStore.consume(input.token);
    if (!claimed) throw this.invalidToken();

    // 4. Финализация (ротация ключа + пароль + vault + отзыв сессий) — Story 3.3.
    try {
      await this.finalization.finalize({
        subjectId: claimed.subjectId,
        username: claimed.username,
        coopname: claimed.coopname,
        newPublicKey: input.newPublicKey,
        vaultBlob: input.vaultBlob,
        newPassword: input.newPassword,
        ip,
        trigger: claimed.forceRecovery ? 'force_recovery' : 'recovery',
      });
    } catch (err) {
      await this.recordConfirmed(claimed, secondFactor, 'failure', ip);
      throw err;
    }

    await this.recordConfirmed(claimed, secondFactor, 'success', ip);
    return { username: claimed.username };
  }

  /**
   * Второй фактор подтверждения. У пайщика без TOTP (и у ссылки force-recovery,
   * выданной председателем по согласию/решению собрания) кода нет — это не отказ.
   */
  private async checkSecondFactor(
    payload: { subjectId: string; forceRecovery?: boolean },
    code: string | undefined,
  ): Promise<'totp' | 'none'> {
    if (payload.forceRecovery) return 'none';
    if (!(await this.twoFactor.isEnabled(payload.subjectId))) return 'none';
    const codeOk = await this.twoFactor.verify(payload.subjectId, code ?? '');
    if (!codeOk) {
      throw new AuthV2Error(
        AuthV2ErrorCode.InvalidTwoFactorCode,
        t('authV2.recoveryConfirmService.invalidTotpCodeMessage'),
      );
    }
    return 'totp';
  }

  /** Аудит подтверждения без секретов: ни пароля, ни ключа, ни кода, ни токена. */
  private async recordConfirmed(
    claimed: { subjectId: string; forceRecovery?: boolean },
    secondFactor: 'totp' | 'none',
    result: 'success' | 'failure',
    ip: string | null,
  ): Promise<void> {
    await this.audit.record({
      event: 'coopid.recovery.confirmed',
      subjectId: claimed.subjectId,
      actor: 'self',
      result,
      context: {
        strategy: 'email_magic_link',
        second_factor: secondFactor,
        ...(claimed.forceRecovery ? { force_recovery: true } : {}),
      },
      ip,
    });
  }

  /**
   * Отмена восстановления («это не я» / случайное письмо): сжечь magic-link токен,
   * чтобы по нему нельзя было сменить ключ. Пароль не менялся (его и не было).
   */
  async cancel(token: string, ip: string | null): Promise<void> {
    const payload = await this.tokenStore.consume(token);
    if (!payload) throw this.invalidToken();
    await this.audit.record({
      event: 'coopid.recovery.cancelled',
      subjectId: payload.subjectId,
      actor: 'self',
      result: 'success',
      context: { strategy: 'email_magic_link' },
      ip,
    });
  }

  private invalidToken(): AuthV2Error {
    return new AuthV2Error(
      AuthV2ErrorCode.InvalidRecoveryToken,
      t('authV2.recoveryConfirmService.invalidRecoveryLinkMessage'),
    );
  }
}
