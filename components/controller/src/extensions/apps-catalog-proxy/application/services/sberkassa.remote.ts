import { Inject, Injectable } from '@nestjs/common';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import {
  MESSAGE_CHANNEL_PORT,
  PAYMENT_PORT,
  type IMessageChannelPort,
  type IPaymentPort,
  type InnerPage,
  type InnerPageRequest,
  type InnerPayment,
  type InnerPaymentConfirmation,
  type InnerPaymentFilters,
} from '@coopenomics/innercoop';
import { EXTENSION_ROW_BY_PACKAGE } from './marketplace.remote';

const PAGE_NAME_RE = /^[a-z][a-z0-9-]{0,47}$/;
const QUERY_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const QUERY_KEYS_MAX = 8;
const QUERY_VALUE_MAX = 256;

/**
 * Проверить и нормализовать ссылку подтверждения от приложения каталога (13F-3):
 * имя стола (`app`) жёстко задаётся ядром по пакету, чтобы приложение не могло
 * указать чужой рабочий стол.
 */
function sanitizeConfirmation(packageId: string, raw: unknown): InnerPaymentConfirmation | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const app = EXTENSION_ROW_BY_PACKAGE[packageId];
  const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 80) : '';
  const operationId = typeof obj.operation_id === 'string' ? obj.operation_id.trim().slice(0, 128) : '';
  const page = typeof obj.page === 'string' ? obj.page.trim() : '';
  if (!app || !label || !operationId || !PAGE_NAME_RE.test(page)) return undefined;

  let query: Record<string, string> | undefined;
  if (obj.query && typeof obj.query === 'object' && !Array.isArray(obj.query)) {
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(obj.query as Record<string, unknown>)) {
      if (Object.keys(clean).length >= QUERY_KEYS_MAX) break;
      if (QUERY_KEY_RE.test(key) && typeof val === 'string' && val.length <= QUERY_VALUE_MAX) {
        clean[key] = val;
      }
    }
    if (Object.keys(clean).length > 0) query = clean;
  }

  const confirmedAt =
    typeof obj.confirmed_at === 'string' && obj.confirmed_at.length <= 64 ? obj.confirmed_at.trim() : undefined;

  return {
    app,
    label,
    operation_id: operationId,
    page,
    ...(query ? { query } : {}),
    ...(confirmedAt ? { confirmed_at: confirmedAt } : {}),
  };
}

/**
 * Порты ядра для «Сберкассы» в своём контейнере (вынос робота Сбер-платежей).
 *
 * Робот ищет ожидающие входящие платежи, подтверждает оплату и просит шлюз
 * провести зачисление. Всё это закреплено за пакетом `@voskhod/sberkassa`:
 * другой пакет, даже с согласием председателя, вызов не получит.
 */
export const SBERKASSA_REMOTE_PORTS = {
  /** Платежи для Сберкассы: поиск ожидающих поступлений, подтверждение оплаты и сигнал шлюзу. */
  sberkassaPayments: ['findByHash', 'list', 'update', 'notifyOrderStatus'],
} as const;

export type SberkassaRemotePortName = keyof typeof SBERKASSA_REMOTE_PORTS;

/** Пакеты, которым ядро отвечает на порты «Сберкассы». */
export const SBERKASSA_REMOTE_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/sberkassa']);

export function isSberkassaRemotePort(port: string): port is SberkassaRemotePortName {
  return Object.prototype.hasOwnProperty.call(SBERKASSA_REMOTE_PORTS, port);
}

/** Платёж в ответе порта: даты приходят по сети строками ISO — превращаем в Date. */
function revivePayment<T>(value: T): T {
  const fields = ['expired_at', 'completed_at', 'failed_at', 'created_at', 'updated_at'] as const;
  const revive = (row: unknown): unknown => {
    if (!row || typeof row !== 'object') return row;
    const record = row as Record<string, unknown>;
    for (const field of fields) {
      const raw = record[field];
      if (typeof raw === 'string' && raw !== '') record[field] = new Date(raw);
    }
    return record;
  };
  if (Array.isArray(value)) return value.map(revive) as unknown as T;
  if (value && typeof value === 'object' && 'items' in (value as Record<string, unknown>)) {
    const page = value as unknown as InnerPage<InnerPayment>;
    return { ...page, items: (page.items ?? []).map(revive) as InnerPayment[] } as unknown as T;
  }
  return revive(value) as T;
}

@Injectable()
export class SberkassaRemote {
  constructor(
    @Inject(PAYMENT_PORT) private readonly payments: IPaymentPort,
    @Inject(MESSAGE_CHANNEL_PORT) private readonly messageChannel: IMessageChannelPort,
  ) {}

  /**
   * @throws DomainError `APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY` — пакет не `@voskhod/sberkassa`.
   */
  async call(packageId: string, port: SberkassaRemotePortName, method: string, args: unknown[]): Promise<unknown> {
    if (!SBERKASSA_REMOTE_PACKAGES.has(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY', { package_id: packageId, port });
    }
    if (port !== 'sberkassaPayments') {
      throw DomainError.notFound('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', { port, method });
    }
    return this.dispatch(packageId, method, args);
  }

  private async dispatch(packageId: string, method: string, args: unknown[]): Promise<unknown> {
    switch (method) {
      case 'findByHash':
        return revivePayment(await this.payments.findByHash(String(args[0] ?? '')));
      case 'list':
        return revivePayment(
          await this.payments.list((args[0] ?? {}) as InnerPaymentFilters, (args[1] ?? {}) as InnerPageRequest),
        );
      case 'update': {
        const raw = (args[1] ?? {}) as Partial<InnerPayment>;
        const patch: Partial<InnerPayment> = { ...raw };
        if ('confirmation' in raw) {
          const clean = sanitizeConfirmation(packageId, raw.confirmation);
          if (clean) patch.confirmation = clean;
          else delete patch.confirmation;
        }
        return revivePayment(await this.payments.update(String(args[0] ?? ''), patch));
      }
      case 'notifyOrderStatus':
        return this.notifyOrderStatus(args[0]);
      default:
        throw DomainError.notFound('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', { port: 'sberkassaPayments', method });
    }
  }

  /** Сигнал шлюзу ядра: платёж подтверждён банковской выпиской, провести зачисление. */
  private async notifyOrderStatus(input: unknown): Promise<null> {
    const payload = (input ?? {}) as Record<string, unknown>;
    if (typeof payload.id !== 'string' || !payload.id || typeof payload.status !== 'string' || !payload.status) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_SBERKASSA_STATUS_INVALID');
    }
    await this.messageChannel.publish(`${platformSettings().coopname}:orderStatusUpdate`, {
      id: payload.id,
      status: payload.status,
    });
    return null;
  }
}
