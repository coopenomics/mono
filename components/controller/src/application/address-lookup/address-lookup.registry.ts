import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { IAddressLookupAppPort, IAddressLookupRegistryPort, InnerAddressRecord } from '@coopenomics/innercoop';
import {
  LookupTimeoutError,
  ORGANIZATION_LOOKUP_TIMEOUT_MS,
  withTimeout,
} from '~/application/organization-lookup/organization-lookup.registry';

/** Итог проверки адреса анкеты по реестру страны. */
export enum AddressCheck {
  /** Адрес выбран из реестра, текст совпадает с реестром. */
  VERIFIED = 'verified',
  /** Поставщик ответил, а адреса нет в реестре или текст с ним расходится. */
  REJECTED = 'rejected',
  /** Поставщика нет, он не ответил или исчерпал лимит — адрес принимается без проверки. */
  UNAVAILABLE = 'unavailable',
}

/** Предел числа подсказок в ответе анкете. */
const SUGGESTIONS_LIMIT = 10;

/** Сравнение адресов без учёта регистра и лишних пробелов. */
export function sameAddress(left: string, right: string): boolean {
  const norm = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(left) === norm(right);
}

/**
 * Реестр поставщиков адресов (C28-106).
 *
 * Поставщик один — приложение каталога через посредника оркестратора («Робот
 * реквизитов и адресов» для России). Подсказки при сбое отвечают пусто: анкета
 * остаётся со свободным вводом. Проверка различает «адреса нет в реестре» и
 * «поставщик недоступен»: первое — отказ регистрации, второе — адрес
 * принимается без проверки (решение владельца 07.12.2026).
 */
@Injectable()
export class AddressLookupRegistry implements IAddressLookupRegistryPort {
  private readonly logger = new Logger(AddressLookupRegistry.name);
  private remote: IAddressLookupAppPort | null = null;

  registerRemote(source: IAddressLookupAppPort): void {
    this.remote = source;
  }

  /** Страны, для которых анкета подсказывает и проверяет адрес; поставщик не ответил — пусто. */
  async countries(): Promise<string[]> {
    if (!this.remote) return [];
    try {
      const countries = await withTimeout(this.remote.countries(), ORGANIZATION_LOOKUP_TIMEOUT_MS);
      return Array.isArray(countries) ? countries : [];
    } catch (error) {
      // i18n-ignore: имя шага для записи в журнал узла
      this.warn('страны', error);
      return [];
    }
  }

  /** Подсказки адреса; сбой поставщика — пусто, пайщик вводит адрес сам. */
  async suggest(country: string, query: string): Promise<InnerAddressRecord[]> {
    if (!this.remote || !query.trim()) return [];
    try {
      const found = await withTimeout(this.remote.suggestAddress(country, query.trim()), ORGANIZATION_LOOKUP_TIMEOUT_MS);
      return (Array.isArray(found) ? found : []).filter(isRecord).slice(0, SUGGESTIONS_LIMIT);
    } catch (error) {
      // i18n-ignore: имя шага для записи в журнал узла
      this.warn('подсказки', error);
      return [];
    }
  }

  /**
   * Проверить адрес анкеты: код из подсказок и текст, который пойдёт в
   * документы. Без кода при доступном поставщике адрес не проверен.
   */
  async check(country: string, address: string, id?: string | null): Promise<AddressCheck> {
    if (!this.remote) return AddressCheck.UNAVAILABLE;
    if (!(await this.countries()).includes(country)) return AddressCheck.UNAVAILABLE;
    if (!id) return AddressCheck.REJECTED;
    let found: InnerAddressRecord | null;
    try {
      found = await withTimeout(this.remote.findAddress(country, id), ORGANIZATION_LOOKUP_TIMEOUT_MS);
    } catch (error) {
      // i18n-ignore: имя шага для записи в журнал узла
      this.warn('проверка', error);
      return AddressCheck.UNAVAILABLE;
    }
    if (!found || !isRecord(found)) return AddressCheck.REJECTED;
    return sameAddress(found.value, address) ? AddressCheck.VERIFIED : AddressCheck.REJECTED;
  }

  private warn(what: string, error: unknown): void {
    // i18n-ignore: причина сбоя для записи в журнал узла
    const reason = error instanceof LookupTimeoutError ? 'не ответил вовремя' : ((error as Error)?.message ?? String(error));
    // i18n-ignore: запись в журнал узла о сбое поставщика адресов
    this.logger.warn(`Поставщик адресов (${what}): ${reason}`);
  }
}

function isRecord(value: unknown): value is InnerAddressRecord {
  const record = value as InnerAddressRecord | null;
  return Boolean(record && typeof record.value === 'string' && typeof record.id === 'string' && record.value && record.id);
}

@Global()
@Module({
  providers: [AddressLookupRegistry],
  exports: [AddressLookupRegistry],
})
export class AddressLookupRegistryModule {}
