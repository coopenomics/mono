import { createHash } from 'crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Workflows } from '@coopenomics/notifications';
import {
  NOTIFICATION_OUTBOX_REPOSITORY,
  type NotificationOutboxCreate,
  type NotificationOutboxRepository,
} from '~/domain/notification/repositories/notification-store.repository';
import { NotificationOutboxStatus } from '~/domain/notification/interfaces/notification-outbox.domain.interface';
import type { InnerNotifyInput, InnerNotifyRecipient, InnerNotifyResult } from '@coopenomics/innercoop';
import { NotificationChannel } from '~/domain/notification/interfaces/notify-input.domain.interface';
import { VARS_REPOSITORY, type VarsRepository } from '~/domain/common/repositories/vars.repository';
import { ORGANIZATION_REPOSITORY, type OrganizationRepository } from '~/domain/common/repositories/organization.repository';
import {
  isOfficialCoopName,
  resolveCooperativeDisplayName,
  resolveCooperativeNameParts,
  type CooperativeNameSources,
} from '~/shared/utils/coop-display-name.util';

/** Каналы, активные в MVP. step.type каталога может нести и delay/digest/sms — игнорируем. */
const ACTIVE_CHANNELS: readonly NotificationChannel[] = [
  NotificationChannel.EMAIL,
  NotificationChannel.IN_APP,
  NotificationChannel.PUSH,
];

/** Поля payload, в которых шаблоны выводят отображаемое наименование кооператива. */
const COOP_DISPLAY_NAME_FIELDS = ['coopShortName', 'coopName', 'cooperativeName'] as const;

/**
 * Сценарии узла оператора/провайдера, где получателем (`recipient.username`) выступает
 * подключаемый/обслуживаемый кооператив, а не пайщик текущего узла.
 */
const HUB_COOP_TARGET_WORKFLOWS = new Set<string>([
  Workflows.BillingBalanceLow.id,
  Workflows.BillingBalanceDepleted.id,
  Workflows.TrialEnding.id,
  Workflows.SubscriptionPaymentDue.id,
  Workflows.SubscriptionPastDue.id,
  Workflows.SubscriptionSuspended.id,
  Workflows.PackageQuotaExceeded.id,
  Workflows.ServerProvisioned.id,
]);

/**
 * Роутер Центра уведомлений: половина порта `INotificationPort`, отвечающая за
 * постановку уведомления с уже готовым получателем.
 *
 * Сам порт реализует `NotificationInnercoopAdapter` — он добавляет отправку по
 * учётному имени, для которой нужен доступ к учётным записям. Здесь `implements`
 * намеренно нет: класс покрывает только `notify`.
 *
 * Принимает `notify()`, по типу уведомления резолвит набор каналов из каталога
 * `@coopenomics/notifications` (`steps[].type`), и для каждой пары получатель×канал
 * пишет идемпотентную строку в `notification_outbox`. Сама не отправляет —
 * отправку подхватывает worker (эпик 3).
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @Inject(NOTIFICATION_OUTBOX_REPOSITORY)
    private readonly outboxRepository: NotificationOutboxRepository,
    @Optional()
    @Inject(VARS_REPOSITORY)
    private readonly varsRepository?: VarsRepository,
    @Optional()
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepository?: OrganizationRepository
  ) {}

  /** Строки очереди пишутся одной пачкой (at-least-once). */
  async notify(input: InnerNotifyInput): Promise<InnerNotifyResult> {
    const channels = this.resolveChannels(input.workflowId);
    if (channels.length === 0) {
      this.logger.warn(`Тип уведомления '${input.workflowId}' не имеет активных каналов — пропуск`);
      return { acknowledged: false, outboxIds: [] };
    }

    const recipients = Array.isArray(input.to) ? input.to : [input.to];
    const rows: NotificationOutboxCreate[] = [];
    const sourcesCache = new Map<string, CooperativeNameSources>();

    for (const recipient of recipients) {
      const sanitizedPayload = await this.sanitizeCoopNameFields(input, recipient, sourcesCache);
      const normalizedInput: InnerNotifyInput =
        sanitizedPayload === input.payload ? input : { ...input, payload: sanitizedPayload };

      for (const channel of channels) {
        // email-канал требует подтверждённого адреса (gate); иначе строку не плодим.
        if (channel === NotificationChannel.EMAIL && !recipient.email) continue;
        rows.push(this.buildRow(normalizedInput, recipient, channel));
      }
    }

    if (rows.length === 0) return { acknowledged: false, outboxIds: [] };

    // Повторный notify() с тем же ключом идемпотентности строк не плодит:
    // возвращаются ключи только реально вставленных.
    const outboxIds = await this.outboxRepository.insertIgnoringDuplicates(rows);
    return { acknowledged: true, outboxIds };
  }

  /**
   * Защита от утечки технического `coopname` в тексты пользовательских уведомлений.
   *
   * Любой отправитель (ядро, встроенное расширение, внешнее приложение каталога или
   * внешний биллинг) может передать `coopname` вместо официального наименования
   * кооператива (или пустую строку). Центр уведомлений подменяет такие значения на
   * официальное наименование из реквизитов/карточки организации; если оно недоступно —
   * очищает поле, чтобы техническое имя аккаунта не попадало в письмо.
   */
  private async sanitizeCoopNameFields(
    input: InnerNotifyInput,
    recipient: InnerNotifyRecipient,
    sourcesCache: Map<string, CooperativeNameSources>
  ): Promise<Record<string, unknown> | undefined> {
    const rawPayload = input.payload;
    if (!rawPayload || typeof rawPayload !== 'object') return rawPayload;

    let next: Record<string, unknown> | null = null;
    const setField = (key: string, value: string): void => {
      if (!next) next = { ...rawPayload };
      next[key] = value;
    };

    for (const field of COOP_DISPLAY_NAME_FIELDS) {
      await this.sanitizeDisplayField(input, recipient, rawPayload, field, sourcesCache, setField);
    }

    await this.sanitizeNameParts(input.coopname, rawPayload, sourcesCache, setField);

    return next ?? rawPayload;
  }

  private async sanitizeDisplayField(
    input: InnerNotifyInput,
    recipient: InnerNotifyRecipient,
    rawPayload: Record<string, unknown>,
    field: (typeof COOP_DISPLAY_NAME_FIELDS)[number],
    sourcesCache: Map<string, CooperativeNameSources>,
    setField: (key: string, value: string) => void
  ): Promise<void> {
    if (!(field in rawPayload)) return;
    const rawValue = typeof rawPayload[field] === 'string' ? rawPayload[field] : '';
    const targetCoop = this.targetCoopForDisplayField(input, recipient, field, rawValue);
    if (!targetCoop) return;

    const sources = await this.loadCoopNameSources(targetCoop, targetCoop === input.coopname, sourcesCache);
    const resolved = resolveCooperativeDisplayName(targetCoop, sources);
    if (resolved !== rawValue) setField(field, resolved);
  }

  private targetCoopForDisplayField(
    input: InnerNotifyInput,
    recipient: InnerNotifyRecipient,
    field: (typeof COOP_DISPLAY_NAME_FIELDS)[number],
    rawValue: string
  ): string | null {
    const trimmed = rawValue.trim();
    const matchesOwn = trimmed.toLowerCase() === input.coopname.trim().toLowerCase();
    const matchesRecipient =
      Boolean(recipient.username) &&
      field !== 'coopShortName' &&
      trimmed.toLowerCase() === recipient.username!.trim().toLowerCase();

    if (trimmed && !matchesOwn && !matchesRecipient) return null;
    const useRecipient = (HUB_COOP_TARGET_WORKFLOWS.has(input.workflowId) || matchesRecipient) && recipient.username;
    return useRecipient ? recipient.username! : input.coopname;
  }

  private async sanitizeNameParts(
    coopname: string,
    rawPayload: Record<string, unknown>,
    sourcesCache: Map<string, CooperativeNameSources>,
    setField: (key: string, value: string) => void
  ): Promise<void> {
    if (!('short_abbr' in rawPayload) || !('name' in rawPayload)) return;
    const rawName = typeof rawPayload.name === 'string' ? rawPayload.name : '';
    if (isOfficialCoopName(rawName, coopname)) return;

    const rawAbbr = typeof rawPayload.short_abbr === 'string' ? rawPayload.short_abbr : '';
    const sources = await this.loadCoopNameSources(coopname, true, sourcesCache);
    const parts = resolveCooperativeNameParts(coopname, sources);
    if (parts.short_abbr !== rawAbbr) setField('short_abbr', parts.short_abbr);
    if (parts.name !== rawName) setField('name', parts.name);
  }

  private async loadCoopNameSources(
    coopname: string,
    includeOwnVars: boolean,
    cache: Map<string, CooperativeNameSources>
  ): Promise<CooperativeNameSources> {
    const cacheKey = `${coopname}:${includeOwnVars ? '1' : '0'}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const [organization, vars] = await Promise.all([
      this.organizationRepository
        ? this.organizationRepository.findByUsername(coopname).catch(() => null)
        : Promise.resolve(null),
      includeOwnVars && this.varsRepository ? this.varsRepository.get().catch(() => null) : Promise.resolve(null),
    ]);

    const sources: CooperativeNameSources = { organization, vars };
    cache.set(cacheKey, sources);
    return sources;
  }

  /** Каналы доставки типа уведомления из каталога (steps[].type), только активные в MVP, без дублей. */
  private resolveChannels(workflowId: string): NotificationChannel[] {
    const definition = Workflows.workflowsById[workflowId];
    if (!definition) {
      this.logger.warn(`Тип уведомления '${workflowId}' не найден в каталоге @coopenomics/notifications`);
      return [];
    }
    const channels = new Set<NotificationChannel>();
    for (const step of definition.steps) {
      const channel = step.type as NotificationChannel;
      if (ACTIVE_CHANNELS.includes(channel)) channels.add(channel);
    }
    return [...channels];
  }

  private buildRow(
    input: InnerNotifyInput,
    recipient: InnerNotifyRecipient,
    channel: NotificationChannel
  ): NotificationOutboxCreate {
    return {
      coopname: input.coopname,
      workflowId: input.workflowId,
      channel,
      recipientSubscriberId: recipient.subscriberId,
      recipientEmail: recipient.email,
      recipientUsername: recipient.username,
      payload: input.payload,
      actorSubscriberId: input.actor?.subscriberId,
      idempotencyKey: this.computeIdempotencyKey(input, recipient, channel),
      status: NotificationOutboxStatus.PENDING,
      attempts: 0,
      maxAttempts: 5,
      scheduledAt: new Date(),
    };
  }

  /**
   * Ключ идемпотентности (story 1.5):
   * sha256(coopname | workflowId | subscriberId | channel | stable(payload)).
   * Канал входит в ключ — одна строка на канал (иначе fan-out на 2+ канала
   * ловит unique-индекс). payload сериализуется детерминированно (сортировка ключей),
   * чтобы перестановка полей не меняла ключ.
   */
  private computeIdempotencyKey(input: InnerNotifyInput, recipient: InnerNotifyRecipient, channel: NotificationChannel): string {
    const material = [
      input.coopname,
      input.workflowId,
      recipient.subscriberId,
      channel,
      stableStringify(input.payload ?? {}),
    ].join('|');
    return createHash('sha256').update(material).digest('hex');
  }
}

/** Детерминированная сериализация: ключи объектов сортируются рекурсивно. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}
