import { Injectable, Inject, Logger } from '@nestjs/common';
import type { RegisteredAccountDomainInterface } from '~/domain/account/interfaces/registeted-account.interface';
import { AccountDomainService } from '~/domain/account/services/account-domain.service';
import { AuthDomainService } from '~/domain/auth/services/auth-domain.service';
import { UserDomainService, USER_DOMAIN_SERVICE } from '~/domain/user/services/user-domain.service';
import { TokenApplicationService } from '~/application/token/services/token-application.service';
import { BLOCKCHAIN_PORT, BlockchainPort } from '~/domain/common/ports/blockchain.port';
import type { LoginInputDomainInterface } from '~/domain/auth/interfaces/login-input-domain.interface';
import type { StartResetKeyInputDomainInterface } from '~/domain/auth/interfaces/start-reset-key-input.interface';
import type { ResetKeyInputDomainInterface } from '~/domain/auth/interfaces/reset-key-input.interface';
import type { RefreshInputDomainInterface } from '~/domain/auth/interfaces/refresh-input.interface';
import type { LogoutInputDomainInterface } from '~/domain/auth/interfaces/logout-input-domain.interface';
import { tokenTypes } from '~/types/token.types';
import config from '~/config/config';
import { NotificationSenderService } from '~/application/notification/services/notification-sender.service';
import { Workflows } from '@coopenomics/notifications';
import { normalizeUserEmail } from '~/utils/normalize-user-email';
import { LoginTwoFactorService } from '~/application/auth-v2/login-2fa/login-two-factor.service';
import { VaultService } from '~/application/auth-v2/vault/vault.service';
import { KeyRevocationService } from '~/application/auth-v2/key-revocation/key-revocation.service';
import { DomainError } from '@coopenomics/extension-kit';

@Injectable()
export class AuthInteractor {
  private readonly logger = new Logger(AuthInteractor.name);

  constructor(
    private readonly accountDomainService: AccountDomainService,
    private readonly notificationSenderService: NotificationSenderService,
    private readonly authDomainService: AuthDomainService,
    private readonly tokenApplicationService: TokenApplicationService,
    @Inject(BLOCKCHAIN_PORT) private readonly blockchainPort: BlockchainPort,
    @Inject(USER_DOMAIN_SERVICE) private readonly userDomainService: UserDomainService,
    private readonly loginTwoFactor: LoginTwoFactorService,
    private readonly vault: VaultService,
    private readonly keyRevocation: KeyRevocationService
  ) {}

  async login(data: LoginInputDomainInterface): Promise<RegisteredAccountDomainInterface> {
    const user = await this.authDomainService.loginUserWithSignature(data.email, data.now, data.signature);

    // Ключ, отозванный председателем, вход не открывает: пайщик сначала восстанавливает доступ.
    await this.keyRevocation.assertNotRevoked(user.username);

    // Гейт миграции: пайщик с установленным паролем (vault-блоб существует)
    // входит только новым контуром. Иначе «вход только по паролю» держался бы
    // лишь на UI: ключ из vault (или старого keystore) открывал бы обход всей
    // цепочки пароль → 2FA. Не мигрировавшие аккаунты (SDK-интеграции, EMP)
    // этим гейтом не задеваются — у них строки vault нет.
    const migrated = await this.vault.retrieve({ subject_type: 'participant', subject_id: user.username });
    if (migrated) {
      throw DomainError.unauthorized('AUTH_PASSWORD_SET_KEY_LOGIN_DISABLED');
    }

    // 2FA-гейт: легаси-вход по подписи не умеет второй фактор, а выпуск токенов
    // мимо него обесценил бы защиту (пароль → расшифровка ключа → подпись).
    // Пайщик с включённым подтверждением входа входит только новым контуром.
    if (await this.loginTwoFactor.hasEnabledFactorSettings(user.id)) {
      throw DomainError.unauthorized('AUTH_2FA_ENABLED_KEY_LOGIN_DISABLED');
    }

    const tokens = await this.tokenApplicationService.generateAuthTokens(user.id);
    const account = await this.accountDomainService.getAccount(user.username);

    return {
      account,
      tokens,
    };
  }

  async logout(data: LogoutInputDomainInterface): Promise<void> {
    // Удаляем refresh токен
    if (data.refresh_token) {
      await this.tokenApplicationService.findOneAndDelete(data.refresh_token, tokenTypes.REFRESH);
    }

    // Удаляем access токен (если он передан)
    if (data.access_token) {
      await this.tokenApplicationService.findOneAndDelete(data.access_token, tokenTypes.ACCESS);
    }
  }

  async startResetKey(data: StartResetKeyInputDomainInterface): Promise<void> {
    const email = normalizeUserEmail(data.email);
    const user = await this.userDomainService.getUserByEmail(email);
    if (!user) {
      throw new Error('User not found');
    }
    const resetKeyToken = await this.tokenApplicationService.generateResetKeyToken(email, user.id);

    if (!user) {
      throw new Error('User not found');
    }

    const resetUrl = `${config.frontend_url}/${config.coopname}/auth/reset-key?token=${resetKeyToken}`;

    await this.notificationSenderService.sendNotificationToUser(user.username, Workflows.ResetKey.id, { resetUrl });
  }

  /** Почта приглашённого по токену приглашения; токен не расходуется. */
  async inviteRecipient(token: string): Promise<{ email: string }> {
    try {
      const tokenDoc = await this.tokenApplicationService.verifyToken({ token, types: [tokenTypes.INVITE] });
      const user =
        (await this.userDomainService.findUserById(tokenDoc.userId)) ??
        (await this.userDomainService.findUserByLegacyMongoId(tokenDoc.userId));
      if (!user?.email) throw new Error('user not found');
      return { email: user.email };
    } catch {
      throw DomainError.unauthorized('AUTH_INVITE_TOKEN_INVALID');
    }
  }

  async resetKey(data: ResetKeyInputDomainInterface): Promise<void> {
    try {
      const resetKeyTokenDoc = await this.tokenApplicationService.verifyToken({
        token: data.token,
        types: [tokenTypes.RESET_KEY, tokenTypes.INVITE],
      });

      // Сначала пытаемся найти пользователя по обычному ID (для новых пользователей)
      let user = await this.userDomainService.findUserById(resetKeyTokenDoc.userId);

      // Если не найден по обычному ID, пробуем найти по legacy MongoDB ID (для старых пользователей)
      if (!user) {
        user = await this.userDomainService.findUserByLegacyMongoId(resetKeyTokenDoc.userId);
      }

      if (!user) {
        throw DomainError.unauthorized('AUTH_USER_NOT_FOUND');
      }

      await this.blockchainPort.changeKey({
        coopname: config.coopname,
        changer: config.coopname,
        username: user.username,
        public_key: data.public_key,
      });

      // Ссылка приглашения и сброса ключа приходит письмом: переход по ней
      // доказывает владение ящиком, и просить подтвердить почту ещё раз незачем.
      await this.userDomainService.updateUserById(user.id, { public_key: data.public_key, is_email_verified: true });

      // Ключ сменён — отзыв прежнего ключа закрыт, вход новым открыт.
      await this.keyRevocation.markRecovered(user.username);

      // Гасится токен того вида, по которому пришли. До 19.10.2026 удалялись
      // только токены сброса, и ссылка из письма-приглашения оставалась живой
      // до истечения срока: по ней можно было ещё раз сменить ключ — после
      // установки пароля это рассогласовывало ключ с его хранилищем.
      await this.tokenApplicationService.deleteTokens({ userId: user.id, type: resetKeyTokenDoc.type });
    } catch (error: any) {
      this.logger.error(`Ошибка сброса ключа: ${error.message}`, error.stack);
      throw DomainError.unauthorized('AUTH_KEY_RESET_ERROR');
    }
  }

  async refresh(data: RefreshInputDomainInterface): Promise<RegisteredAccountDomainInterface> {
    try {
      const refreshTokenDoc = await this.tokenApplicationService.verifyToken({
        token: data.refresh_token,
        types: [tokenTypes.REFRESH],
      });
      // Сначала пытаемся найти пользователя по обычному ID (для новых пользователей)
      let user = await this.userDomainService.findUserById(refreshTokenDoc.userId);

      // Если не найден по обычному ID, пробуем найти по legacy MongoDB ID (для старых пользователей)
      if (!user) {
        user = await this.userDomainService.findUserByLegacyMongoId(refreshTokenDoc.userId);
      }

      if (!user) {
        throw DomainError.unauthorized('AUTH_USER_NOT_FOUND');
      }

      const deleted = await this.tokenApplicationService.findOneAndDelete(data.refresh_token, tokenTypes.REFRESH);
      if (!deleted) {
        throw DomainError.unauthorized('AUTH_UPDATE_UNKNOWN_ERROR');
      }
      const tokens = await this.tokenApplicationService.generateAuthTokens(user.id);

      const account = await this.accountDomainService.getAccount(user.username);

      return {
        account,
        tokens,
      };
    } catch (error) {
      throw DomainError.unauthorized('AUTH_UPDATE_UNKNOWN_ERROR');
    }
  }

  async verifyEmail(verifyEmailToken: string): Promise<void> {
    await this.authDomainService.verifyEmail(verifyEmailToken);
  }
}
