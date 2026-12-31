import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { REDIS_PORT, type RedisPort } from '~/domain/common/ports/redis.port';
import { TWO_FACTOR_VERIFIER, type ITwoFactorVerifier } from '~/domain/auth-v2/ports/two-factor.port';
import { USER_DOMAIN_SERVICE, type UserDomainService } from '~/domain/user/services/user-domain.service';
import { NotificationService } from '~/application/notification-center/notification.service';
import { t } from '~/i18n';
import {
  DataExportChallengeMethod,
  DataExportSection,
  DataExportTableFormat,
} from '../enums/data-export.enums';
import type { RequestDataExportChallengeInputDTO } from '../dto/data-export.dto';

/** Срок жизни challenge в Redis (10 минут). */
const CHALLENGE_TTL_SEC = 10 * 60;
/** Максимум неверных вводов кода до сжигания challenge. */
const MAX_CODE_ATTEMPTS = 5;
/** Минимальный интервал между повторными отправками email-кода. */
const EMAIL_RESEND_COOLDOWN_SEC = 60;
/** Максимум отправок письма с кодом в рамках одного challenge. */
const MAX_EMAIL_SENDS = 5;
const CHALLENGE_KEY_PREFIX = 'data_export:challenge:';

export interface DataExportChallengeState {
  userId: string;
  username: string;
  coopname: string;
  sections: DataExportSection[];
  tableFormat: DataExportTableFormat;
  includeDocumentFiles: boolean;
  includeAttachments: boolean;
  dateFrom: string | null;
  dateTo: string | null;
  method: DataExportChallengeMethod;
  maskedEmail: string | null;
  emailCodeHash: string | null;
  emailSendCount: number;
}

export interface DataExportVerificationAvailability {
  available: boolean;
  method: DataExportChallengeMethod | null;
  maskedEmail: string | null;
}

export interface IssuedDataExportChallenge {
  challengeToken: string;
  method: DataExportChallengeMethod;
  maskedEmail: string | null;
  expiresSeconds: number;
  cooldownSeconds: number;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashEquals(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Маскирует почту для показа в интерфейсе: `a***n@example.com`. */
export function maskEmail(rawEmail: string | null | undefined): string | null {
  if (!rawEmail || !rawEmail.includes('@')) return null;
  const [local, domain] = rawEmail.split('@');
  if (!local || !domain) return null;
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

/**
 * Step-up двухфакторное подтверждение запуска экспорта данных кооператива.
 *
 * Приоритет: если у председателя подключено приложение-аутентификатор (TOTP) —
 * требуется код из приложения; иначе отправляется 6-значный одноразовый код на
 * подтверждённую почту председателя. Без обоих каналов запуск отклоняется
 * (fail-closed). Параметры выгрузки фиксируются в challenge в Redis до ввода кода.
 */
@Injectable()
export class DataExportChallengeService {
  private readonly logger = new Logger(DataExportChallengeService.name);

  constructor(
    @Inject(REDIS_PORT) private readonly redis: RedisPort,
    @Inject(TWO_FACTOR_VERIFIER) private readonly twoFactor: ITwoFactorVerifier,
    @Inject(USER_DOMAIN_SERVICE) private readonly users: UserDomainService,
    private readonly notifications: NotificationService,
  ) {}

  private challengeKey(token: string): string {
    return `${CHALLENGE_KEY_PREFIX}${token}`;
  }

  /** Определяет доступный канал подтверждения для пользователя. */
  async resolveAvailability(userId: string): Promise<DataExportVerificationAvailability> {
    const [totpEnabled, user] = await Promise.all([
      this.twoFactor.isEnabled(userId),
      this.users.findUserById(userId),
    ]);
    if (totpEnabled) {
      return {
        available: true,
        method: DataExportChallengeMethod.TOTP,
        maskedEmail: maskEmail(user?.email),
      };
    }
    if (user?.email && user.is_email_verified && user.subscriber_id) {
      return {
        available: true,
        method: DataExportChallengeMethod.EMAIL,
        maskedEmail: maskEmail(user.email),
      };
    }
    return { available: false, method: null, maskedEmail: maskEmail(user?.email) };
  }

  private validateChallengeInput(input: RequestDataExportChallengeInputDTO): DataExportSection[] {
    const uniqueSections = [...new Set(input.sections)];
    if (uniqueSections.length === 0) {
      throw DomainError.badRequest('DATA_EXPORT_SECTIONS_REQUIRED');
    }
    if (input.dateFrom && input.dateTo && input.dateFrom.getTime() > input.dateTo.getTime()) {
      throw DomainError.badRequest('DATA_EXPORT_INVALID_DATE_RANGE');
    }
    return uniqueSections;
  }

  /** Создать challenge под конкретные параметры выгрузки. */
  async createChallenge(
    userId: string,
    username: string,
    input: RequestDataExportChallengeInputDTO,
  ): Promise<IssuedDataExportChallenge> {
    const availability = await this.resolveAvailability(userId);
    if (!availability.available || !availability.method) {
      throw DomainError.badRequest('DATA_EXPORT_VERIFICATION_UNAVAILABLE');
    }

    const uniqueSections = this.validateChallengeInput(input);
    const isEmail = availability.method === DataExportChallengeMethod.EMAIL;
    const state: DataExportChallengeState = {
      userId,
      username,
      coopname: config.coopname,
      sections: uniqueSections,
      tableFormat: input.tableFormat,
      includeDocumentFiles: input.includeDocumentFiles,
      includeAttachments: input.includeAttachments,
      dateFrom: input.dateFrom ? input.dateFrom.toISOString() : null,
      dateTo: input.dateTo ? input.dateTo.toISOString() : null,
      method: availability.method,
      maskedEmail: availability.maskedEmail,
      emailCodeHash: null,
      emailSendCount: 0,
    };

    if (isEmail) {
      await this.attachFreshEmailCode(state);
    }

    const token = randomBytes(32).toString('hex');
    await this.redis.set(this.challengeKey(token), JSON.stringify(state), CHALLENGE_TTL_SEC);
    if (isEmail) {
      await this.redis.setSingleUse(`${this.challengeKey(token)}:resend`, '1', EMAIL_RESEND_COOLDOWN_SEC);
    }

    return {
      challengeToken: token,
      method: availability.method,
      maskedEmail: availability.maskedEmail,
      expiresSeconds: CHALLENGE_TTL_SEC,
      cooldownSeconds: isEmail ? EMAIL_RESEND_COOLDOWN_SEC : 0,
    };
  }

  /** Повторно отправить email-код для активного challenge. */
  async resendEmailCode(userId: string, challengeToken: string): Promise<IssuedDataExportChallenge> {
    const state = await this.requireOwnedState(userId, challengeToken);
    if (state.method !== DataExportChallengeMethod.EMAIL) {
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_NOT_EMAIL');
    }
    if (state.emailSendCount >= MAX_EMAIL_SENDS) {
      throw DomainError.tooManyRequests('DATA_EXPORT_CHALLENGE_RESEND_LIMIT');
    }
    const acquired = await this.redis.setSingleUse(
      `${this.challengeKey(challengeToken)}:resend`,
      '1',
      EMAIL_RESEND_COOLDOWN_SEC,
    );
    if (!acquired) {
      throw DomainError.tooManyRequests('DATA_EXPORT_CHALLENGE_RESEND_COOLDOWN');
    }

    await this.attachFreshEmailCode(state);
    const updated = await this.redis.setKeepTtl(this.challengeKey(challengeToken), JSON.stringify(state));
    if (!updated) {
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_EXPIRED');
    }
    const ttl = await this.redis.ttl(this.challengeKey(challengeToken));

    return {
      challengeToken,
      method: state.method,
      maskedEmail: state.maskedEmail,
      expiresSeconds: ttl > 0 ? ttl : CHALLENGE_TTL_SEC,
      cooldownSeconds: EMAIL_RESEND_COOLDOWN_SEC,
    };
  }

  /** Проверить 6-значный код и атомарно сжечь challenge (single-use). */
  async verifyAndConsume(userId: string, challengeToken: string, rawCode: string): Promise<DataExportChallengeState> {
    const state = await this.requireOwnedState(userId, challengeToken);
    const code = (rawCode ?? '').trim();

    let valid = false;
    if (/^\d{6}$/.test(code)) {
      if (state.method === DataExportChallengeMethod.TOTP) {
        valid = await this.twoFactor.verify(state.userId, code);
      } else if (state.emailCodeHash) {
        valid = hashEquals(sha256Hex(code), state.emailCodeHash);
      }
    }

    if (!valid) {
      const attKey = `${this.challengeKey(challengeToken)}:att`;
      const attempts = await this.redis.incrWithTtl(attKey, CHALLENGE_TTL_SEC);
      if (attempts >= MAX_CODE_ATTEMPTS) {
        await this.redis.del(this.challengeKey(challengeToken), attKey);
        throw DomainError.tooManyRequests('DATA_EXPORT_CHALLENGE_TOO_MANY_ATTEMPTS');
      }
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_INVALID_CODE');
    }

    // Атомарное удаление гарантирует, что параллельный запрос с тем же токеном не создаст второе задание.
    const consumedRaw = await this.redis.consumeSingleUse(this.challengeKey(challengeToken));
    if (!consumedRaw) {
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_EXPIRED');
    }
    await this.redis.del(`${this.challengeKey(challengeToken)}:att`, `${this.challengeKey(challengeToken)}:resend`);

    return JSON.parse(consumedRaw) as DataExportChallengeState;
  }

  private async requireOwnedState(userId: string, challengeToken: string): Promise<DataExportChallengeState> {
    if (!challengeToken || !/^[a-f0-9]{64}$/.test(challengeToken)) {
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_EXPIRED');
    }
    const raw = await this.redis.get(this.challengeKey(challengeToken));
    if (!raw) {
      throw DomainError.badRequest('DATA_EXPORT_CHALLENGE_EXPIRED');
    }
    const state = JSON.parse(raw) as DataExportChallengeState;
    if (state.userId !== userId) {
      throw DomainError.forbidden('DATA_EXPORT_CHALLENGE_FORBIDDEN');
    }
    return state;
  }

  private async attachFreshEmailCode(state: DataExportChallengeState): Promise<void> {
    const user = await this.users.findUserById(state.userId);
    if (!user || !user.subscriber_id || !user.email || !user.is_email_verified) {
      throw DomainError.badRequest('DATA_EXPORT_VERIFICATION_UNAVAILABLE');
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // В dev-контуре почта может быть не подключена — печатаем код в лог; в production — никогда.
    if (config.env !== 'production') {
      this.logger.log(`[dev] код подтверждения экспорта данных для ${state.username}: ${code}`);
    }

    const scopeLabel = state.sections.map((section) => t(`dataExport.section.${section}` as never)).join(', ');
    try {
      await this.notifications.notify({
        coopname: config.coopname,
        workflowId: Workflows.DataExportVerificationCode.id,
        to: { subscriberId: user.subscriber_id, email: user.email, username: user.username },
        payload: {
          code,
          scopeLabel,
          ttl: t('dataExport.challenge.codeTtlLabel'),
        },
      });
    } catch (e) {
      this.logger.warn(`Не удалось отправить email-код экспорта для ${state.username}: ${e instanceof Error ? e.message : e}`);
      throw DomainError.internal('DATA_EXPORT_EMAIL_SEND_FAILED');
    }

    state.emailCodeHash = sha256Hex(code);
    state.emailSendCount += 1;
  }
}
