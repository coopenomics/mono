/**
 * Поставщик адресов из государственного адресного реестра страны (C28-106).
 *
 * Анкета вступления подсказывает адрес при вводе, пайщик выбирает его из
 * списка, и узел хранит вместе с текстом код адреса в реестре. При
 * регистрации ядро проверяет код у поставщика: адрес, которого в реестре нет
 * или текст которого расходится с реестром, не принимается.
 *
 * Поставщик — приложение каталога (для России — «Робот реквизитов и адресов»,
 * DaData, адреса ФИАС/ГАР). Ядро спрашивает его через посредника оркестратора.
 * Поставщика нет, он не ответил или исчерпал лимит сервиса — анкета
 * принимает адрес свободным текстом, как без поставщика.
 */

/** Адрес из реестра: текст для документов и код адреса в реестре страны. */
export interface InnerAddressRecord {
  /** Полный адрес одной строкой — так он попадает в документы. */
  value: string;
  /** Код адреса в государственном реестре (для России — код ФИАС/ГАР). */
  id: string;
}

/** Порт приложений «адреса»: имя стоит в манифесте поставщика (`coopenomics.provides`). */
export const ADDRESS_LOOKUP_APP_PORT_NAME = 'address-lookup';

/** Методы порта, открытые посреднику. */
export const ADDRESS_LOOKUP_APP_PORT_METHODS = ['countries', 'suggestAddress', 'findAddress'] as const;

/** Порт приложения-поставщика адресов: страна передаётся в каждом вызове. */
export interface IAddressLookupAppPort {
  /** Страны, чей адресный реестр читает поставщик; ключа сервиса нет — пусто. */
  countries(): Promise<string[]>;
  /** Подсказки по началу адреса; пусто — подсказок нет. */
  suggestAddress(country: string, query: string): Promise<InnerAddressRecord[]>;
  /**
   * Адрес по коду реестра; `null` — реестр такого адреса не знает. Сбой или
   * исчерпанный лимит сервиса — исключение: ядро отличает его от «адреса нет».
   */
  findAddress(country: string, id: string): Promise<InnerAddressRecord | null>;
}

/** Реестр поставщиков адресов: приложение каталога подключается удалённым поставщиком. */
export interface IAddressLookupRegistryPort {
  registerRemote(source: IAddressLookupAppPort): void;
}

export const ADDRESS_LOOKUP_REGISTRY_PORT = Symbol.for('Innercoop.CorePort.AddressLookupRegistry');
