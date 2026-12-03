import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Workflows } from '@coopenomics/notifications';
import {
  ACCOUNT_PORT,
  DOCUMENT_PORT,
  LOGGER_PORT,
  NOTIFICATION_PORT,
  type IAccountPort,
  type IDocumentPort,
  type ILoggerPort,
  type INotificationPort,
  type IAppPowersOfAttorneyPort,
  type IPowersOfAttorneyPort,
  type ISignedDocument,
  type InnerAppPowerOfAttorneyFilter,
  type InnerAppPowerOfAttorneyRegistration,
  type InnerAppPowerOfAttorneyResolution,
  type InnerAppPowerOfAttorneyRow,
  type InnerChainSignedDocument,
  type InnerLapsedAuthority,
  type InnerPowerOfAttorneyType,
} from '@coopenomics/innercoop';
import { DocumentAggregateDTO, DomainError, platformSettings, type PaginationInputDTO, type PaginationResult } from '@coopenomics/extension-kit';
import {
  POWER_OF_ATTORNEY_TYPES,
  daysLeft,
  isoFromRuDate,
  powerOfAttorneyStatus,
  powerOfAttorneyTypesOf,
  renewalDue,
  ruDate,
  todayIso,
  validUntilIso,
  type PowerOfAttorneyRow,
} from '~/domain/power-of-attorney/power-of-attorney';
import {
  POWER_OF_ATTORNEY_REPOSITORY,
  type PowerOfAttorneyRepository,
} from '~/domain/power-of-attorney/repositories/power-of-attorney.repository';
import type { PowerOfAttorneyDTO, PowerOfAttorneyFilterInputDTO } from '../dto/power-of-attorney.dto';
import type { PowerOfAttorneyStatus, PowerOfAttorneyType } from '../dto/power-of-attorney.enums';

/** Мета документа из данных действия; битая мета — пустой объект. */
function metaOf(document: InnerChainSignedDocument | undefined): Record<string, unknown> {
  const meta = document?.meta;
  if (!meta) return {};
  if (typeof meta !== 'string') return meta;
  try {
    return JSON.parse(meta) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Имя аккаунта цепи. */
const ACCOUNT_NAME = /^[a-z1-5.]{1,12}$/;
/** Хэш документа или заявки. */
const HASH = /^[A-Fa-f0-9]{64}$/;
/** Предел длины названия участка в письме. */
const SUBJECT_TITLE_MAX = 255;
/** Предел страницы чтения своих доверенностей приложением. */
const APP_LIST_LIMIT_MAX = 200;

/**
 * Реестр доверенностей кооператива (решения владельца 18.11.2026 и 03.12.2026).
 *
 * Цепь хранит подписи: держатель подписывает доверенность, встречно её
 * подписывает председатель совета или председатель участка. Доверенности
 * выдают приложения: приложение слушает подписи своего контракта и сообщает
 * ядру о доверенности и встречной подписи портом `powersOfAttorney`. Ядро
 * держит один реестр, сквозной номер на кооператив, проверку истёкших
 * полномочий для других столов и напоминание о продлении.
 *
 * Приложение работает только с типами своего пакета (`POWER_OF_ATTORNEY_TYPES`):
 * чужую доверенность оно не запишет, не закроет и не прочтёт.
 */
@Injectable()
export class PowersOfAttorneyService implements IPowersOfAttorneyPort, IAppPowersOfAttorneyPort {
  constructor(
    @Inject(POWER_OF_ATTORNEY_REPOSITORY) private readonly repository: PowerOfAttorneyRepository,
    @Inject(ACCOUNT_PORT) private readonly accountPort: IAccountPort,
    @Inject(NOTIFICATION_PORT) private readonly notificationPort: INotificationPort,
    @Inject(DOCUMENT_PORT) private readonly documentPort: IDocumentPort,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(PowersOfAttorneyService.name);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Порт приложений `powersOfAttorney`
  // ───────────────────────────────────────────────────────────────────────────

  /** Следующий сквозной номер — приложение вписывает его в документ при генерации. */
  async nextNumber(packageId: string, coopname: string): Promise<number> {
    this.assertIssuer(packageId);
    return this.repository.nextNumber(coopname);
  }

  /**
   * Записывает доверенность по событию подписи держателем. Номер, протокол и
   * срок — из меты документа: их вписало приложение при генерации. Дата
   * выдачи — день блока. Повтор той же доверенности ничего не меняет.
   */
  async register(packageId: string, coopname: string, input: InnerAppPowerOfAttorneyRegistration): Promise<number> {
    const type = this.assertOwnType(packageId, input?.type);
    const braname = accountName(input.braname, 'braname');
    const holder = accountName(input.holder, 'holder');
    const document = input.document;
    if (!document || typeof document.hash !== 'string' || !HASH.test(document.hash)) {
      throw DomainError.badRequest('POWER_OF_ATTORNEY_DOCUMENT_INVALID');
    }
    const sourceHash = input.source_hash == null ? null : hash(input.source_hash);
    const signedAt = isoTime(input.signed_at);
    const meta = metaOf(document);
    const issuedAt = todayIso(signedAt);
    const spec = POWER_OF_ATTORNEY_TYPES[type];
    const number = Number(meta.poa_number) || (await this.repository.nextNumber(coopname));
    await this.repository.insertPending({
      coopname,
      number,
      type,
      registry_id: spec.registry_id,
      source: packageId,
      braname,
      subject_title: String(input.subject_title ?? '').slice(0, SUBJECT_TITLE_MAX),
      holder,
      document_hash: document.hash,
      source_hash: sourceHash,
      document,
      protocol_number: String(meta.protocol_number ?? ''),
      protocol_date: String(meta.protocol_date ?? ''),
      issued_at: issuedAt,
      valid_until: isoFromRuDate(meta.valid_until) ?? validUntilIso(issuedAt, spec.term_months),
      signed_at: signedAt,
    });
    this.logger.log(`доверенность № ${number} (${type}) ${holder} по участку ${braname} — на встречной подписи (${packageId})`);
    return number;
  }

  /** Встречная подпись или отказ: меняет только доверенности типов своего пакета. */
  async resolve(packageId: string, input: InnerAppPowerOfAttorneyResolution): Promise<number> {
    const types = this.assertIssuer(packageId);
    if (input?.status !== 'active' && input?.status !== 'declined') {
      throw DomainError.badRequest('POWER_OF_ATTORNEY_RESOLUTION_INVALID');
    }
    const value = hash(input.hash);
    const countersigned = input.status === 'active' && input.countersigned && typeof input.countersigned === 'object' ? input.countersigned : null;
    const at = isoTime(input.at);
    if (input.by === 'document') return this.repository.resolveByDocument(types, value, input.status, countersigned, at);
    if (input.by === 'source') return this.repository.resolveBySource(types, value, input.status, countersigned, at);
    throw DomainError.badRequest('POWER_OF_ATTORNEY_RESOLUTION_INVALID');
  }

  /** Свои доверенности приложения — новые первыми. */
  async list(
    packageId: string,
    coopname: string,
    filter: InnerAppPowerOfAttorneyFilter = {},
    limit = 50,
    offset = 0
  ): Promise<{ rows: InnerAppPowerOfAttorneyRow[]; total: number }> {
    const types = this.assertIssuer(packageId);
    if (filter.type !== undefined && !types.includes(filter.type)) return { rows: [], total: 0 };
    const { rows, total } = await this.repository.list(
      {
        coopname,
        braname: filter.braname ? accountName(filter.braname, 'braname') : undefined,
        holder: filter.holder ? accountName(filter.holder, 'holder') : undefined,
        type: filter.type,
        types,
      },
      Math.max(1, Math.min(Number(limit) || 50, APP_LIST_LIMIT_MAX)),
      Math.max(0, Number(offset) || 0)
    );
    return {
      rows: rows.map(({ renewal_notified_at: _notified, ...row }) => ({
        ...row,
        signed_at: row.signed_at.toISOString(),
        resolved_at: row.resolved_at ? row.resolved_at.toISOString() : null,
      })),
      total,
    };
  }

  /** Типы доверенностей пакета; пакет без своих типов получает отказ. */
  private assertIssuer(packageId: string): InnerPowerOfAttorneyType[] {
    const types = powerOfAttorneyTypesOf(packageId);
    if (types.length === 0) throw DomainError.forbidden('POWER_OF_ATTORNEY_ISSUER_UNKNOWN', { package_id: packageId });
    return types;
  }

  private assertOwnType(packageId: string, type: unknown): InnerPowerOfAttorneyType {
    const types = this.assertIssuer(packageId);
    if (!types.includes(type as InnerPowerOfAttorneyType)) {
      throw DomainError.forbidden('POWER_OF_ATTORNEY_TYPE_NOT_ALLOWED', { package_id: packageId, type: String(type) });
    }
    return type as InnerPowerOfAttorneyType;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Реестр стола совета
  // ───────────────────────────────────────────────────────────────────────────

  async listDTO(filter: PowerOfAttorneyFilterInputDTO, options?: PaginationInputDTO): Promise<PaginationResult<PowerOfAttorneyDTO>> {
    const limit = Math.max(1, Math.min(options?.limit ?? 50, 200));
    const page = Math.max(1, options?.page ?? 1);
    const { rows, total } = await this.repository.list(
      { coopname: filter.coopname, braname: filter.braname, holder: filter.holder, type: filter.type as InnerPowerOfAttorneyType | undefined },
      limit,
      (page - 1) * limit
    );
    const items = await Promise.all(rows.map((row) => this.toDTO(row)));
    return { items, totalCount: total, totalPages: Math.ceil(total / limit), currentPage: page };
  }

  private async toDTO(row: PowerOfAttorneyRow): Promise<PowerOfAttorneyDTO> {
    const signed = row.countersigned ?? row.document;
    const aggregate = await this.documentPort.buildAggregate(signed as unknown as ISignedDocument).catch(() => null);
    return {
      number: row.number,
      type: row.type as PowerOfAttorneyType,
      holder: row.holder,
      holder_name: await this.accountPort.getDisplayName(row.holder).catch(() => row.holder),
      braname: row.braname,
      protocol_number: row.protocol_number,
      protocol_date: row.protocol_date,
      issued_at: row.issued_at,
      valid_until: row.valid_until,
      status: powerOfAttorneyStatus(row) as PowerOfAttorneyStatus,
      renewal_due: renewalDue(row),
      signed_at: row.signed_at,
      resolved_at: row.resolved_at,
      document: aggregate ? new DocumentAggregateDTO(aggregate) : null,
    };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Порт для других столов: полномочия, закрытые истёкшей доверенностью
  // ───────────────────────────────────────────────────────────────────────────

  async listLapsedAuthorities(coopname: string): Promise<InnerLapsedAuthority[]> {
    const today = todayIso();
    const latest = await this.repository.latestActive(coopname);
    return latest
      .filter((row) => row.valid_until < today)
      .map((row) => ({ braname: row.braname, username: row.holder, type: row.type, valid_until: row.valid_until }));
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Напоминание о продлении
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Раз в день: доверенности, у которых до конца срока не больше
   * `renewal_notice_days` дней (либо срок уже истёк), а новая ещё не
   * подписана. Держателю — одно напоминание на доверенность.
   */
  @Cron('0 0 9 * * *', { timeZone: 'Europe/Moscow' })
  async remindRenewals(): Promise<void> {
    try {
      const coopname = platformSettings().coopname;
      const today = todayIso();
      for (const row of await this.repository.latestActive(coopname)) {
        if (row.renewal_notified_at || !renewalDue(row, today)) continue;
        if (await this.repository.hasPendingNewer(row)) continue;
        await this.notifyRenewal(row, today);
        await this.repository.markRenewalNotified(row.id, new Date());
      }
    } catch (error: any) {
      this.logger.error(`Ошибка напоминания о продлении доверенностей: ${error.message}`, error.stack);
    }
  }

  private async notifyRenewal(row: PowerOfAttorneyRow, today: string): Promise<void> {
    const account = await this.accountPort.getAccount(row.holder);
    const subscriberId = account.provider_account?.subscriber_id?.trim();
    const email = account.provider_account?.email;
    if (!subscriberId || !email) return;
    const payload: Workflows.BranchAuthorityExpiring.IPayload = {
      trusteeName: await this.accountPort.getDisplayName(row.holder).catch(() => row.holder),
      branchName: row.subject_title || row.braname,
      poaNumber: String(row.number),
      daysLeft: String(Math.max(daysLeft(row.valid_until, today), 0)),
      validUntil: ruDate(row.valid_until),
      branchUrl: `${platformSettings().frontendUrl}/${row.coopname}/${POWER_OF_ATTORNEY_TYPES[row.type].renewal_path}`,
    };
    await this.notificationPort.notify({
      coopname: row.coopname,
      workflowId: Workflows.BranchAuthorityExpiring.id,
      to: { subscriberId, email, username: row.holder },
      payload,
    });
    this.logger.log(`напоминание о продлении доверенности № ${row.number} отправлено ${row.holder}`);
  }
}

/** Имя аккаунта из входа приложения; иначе — отказ с названием поля. */
function accountName(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ACCOUNT_NAME.test(value)) {
    throw DomainError.badRequest('POWER_OF_ATTORNEY_FIELD_INVALID', { field });
  }
  return value;
}

/** Хэш из входа приложения; иначе — отказ. */
function hash(value: unknown): string {
  if (typeof value !== 'string' || !HASH.test(value)) throw DomainError.badRequest('POWER_OF_ATTORNEY_FIELD_INVALID', { field: 'hash' });
  return value;
}

/** Время ISO 8601 из входа приложения; пусто — сейчас. */
function isoTime(value: unknown): Date {
  if (value === undefined || value === null || value === '') return new Date();
  const at = new Date(String(value));
  if (Number.isNaN(at.getTime())) throw DomainError.badRequest('POWER_OF_ATTORNEY_FIELD_INVALID', { field: 'time' });
  return at;
}
