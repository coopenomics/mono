import type { InnerOrganizationType } from '../core-ports/account.port';

/**
 * Поставщик сведений об организации из государственного реестра страны.
 *
 * Анкета вступления организации спрашивает ИНН первым полем. Если для страны
 * анкеты поставщик зарегистрирован, ядро спрашивает у него сведения и
 * заполняет ими поля анкеты, а пайщик дописывает остальное. Нет поставщика —
 * анкета заполняется вручную.
 *
 * Реестр у каждой страны свой, поэтому поставщик — расширение под одну страну
 * (для России — DaData). Ядро знает поставщиков только по стране: заменить
 * сервис значит поставить другое расширение.
 */

/** Кто подписывает от имени организации — как записано в реестре. */
export interface InnerOrganizationLookupRepresentative {
  last_name?: string;
  first_name?: string;
  middle_name?: string;
  position?: string;
}

/**
 * Сведения из реестра. Пустое поле значит, что реестр его не знает: анкета
 * оставит это поле пайщику.
 */
export interface InnerOrganizationLookupRecord {
  short_name?: string;
  full_name?: string;
  type?: InnerOrganizationType;
  represented_by?: InnerOrganizationLookupRepresentative;
  city?: string;
  /** Юридический адрес. */
  full_address?: string;
  details: {
    inn: string;
    ogrn?: string;
    kpp?: string;
  };
}

/**
 * Сведения об индивидуальном предпринимателе из реестра. Адреса здесь нет:
 * реестр ИП публикует только город, а анкете нужен полный адрес — его пайщик
 * вводит сам.
 */
export interface InnerEntrepreneurLookupRecord {
  last_name?: string;
  first_name?: string;
  middle_name?: string;
  city?: string;
  details: {
    inn: string;
    /** ОГРНИП. */
    ogrn?: string;
  };
}

export interface IOrganizationLookupHook {
  /** Имя расширения в реестре платформы. */
  readonly extensionName: string;
  /** Страна, чей реестр читает поставщик: значение перечня стран ядра, например `Russia`. */
  readonly country: string;

  /** Организация по ИНН; `null` — реестр такой организации не знает. */
  findByInn(inn: string): Promise<InnerOrganizationLookupRecord | null>;

  /**
   * Индивидуальный предприниматель по ИНН. Не у каждой страны реестр ИП
   * доступен: без метода анкета ИП заполняется вручную.
   */
  findEntrepreneurByInn?(inn: string): Promise<InnerEntrepreneurLookupRecord | null>;
}

/**
 * Реестр поставщиков. Расширение кладёт себя сюда при запуске, ядро
 * спрашивает по стране. Остановленное расширение ядро снимает само.
 */
/**
 * Порт приложений «поиск организаций» (01.12.2026): приложение каталога
 * (для России — «Анкета по ИНН») даёт его ядру через посредника
 * оркестратора. Имя стоит в манифесте поставщика (`coopenomics.provides`).
 */
export const ORGANIZATION_LOOKUP_APP_PORT_NAME = 'organization-lookup';

/** Методы порта, открытые посреднику. */
export const ORGANIZATION_LOOKUP_APP_PORT_METHODS = ['countries', 'findByInn', 'findEntrepreneurByInn'] as const;

/** Порт приложения-поставщика сведений по ИНН: страна передаётся в каждом вызове. */
export interface IOrganizationLookupAppPort {
  /** Страны, чей реестр читает поставщик; ключа сервиса нет — пусто. */
  countries(): Promise<string[]>;
  findByInn(country: string, inn: string): Promise<InnerOrganizationLookupRecord | null>;
  findEntrepreneurByInn(country: string, inn: string): Promise<InnerEntrepreneurLookupRecord | null>;
}

export interface IOrganizationLookupRegistryPort {
  register(provider: IOrganizationLookupHook): void;
  /**
   * Подключить приложение каталога — поставщика сведений по ИНН (01.12.2026).
   * Ядро спрашивает его через посредника оркестратора, когда своего
   * расширения для страны нет.
   */
  registerRemote?(source: IOrganizationLookupAppPort): void;
}

export const ORGANIZATION_LOOKUP_REGISTRY_PORT = Symbol.for('Innercoop.CorePort.OrganizationLookupRegistry');
