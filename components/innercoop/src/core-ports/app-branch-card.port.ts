/**
 * Карточка кооперативного участка для приложения «Кооперативный участок»
 * (решение владельца 03.12.2026, 487-43).
 *
 * Совет утверждает учреждение участка, контракт `branch` создаёт участок в
 * цепи. Название, адрес, почту и телефон участка цепь не хранит: их знает
 * приложение из решения собрания. Приложение передаёт их ядру, ядро сверяет
 * участок и его председателя с цепью и само собирает карточку организации
 * участка из реквизитов кооператива: представитель — председатель участка,
 * банковские реквизиты — реквизиты кооператива.
 *
 * Порт открыт только пакету-владельцу участков; пакет вызова ядро берёт из
 * заявки приложения. Удалённые порты приложения — `branchCard.create` и
 * `branchCard.list`.
 */
export interface InnerAppBranchCardInput {
  braname: string;
  /** Председатель участка — избран собранием, назначен контрактом. */
  chairman: string;
  /** Название участка из решения собрания. */
  branch_name: string;
  /** Адрес участка из решения собрания. */
  address: string;
  /** Почта участка; пусто — почта кооператива. */
  email?: string;
  /** Телефон участка; пусто — телефон кооператива. */
  phone?: string;
  /** Дата основания полномочий председателя, ДД.ММ.ГГГГ; пусто — сегодня. */
  based_on_date?: string;
}

/** ФИО пайщика из открытого сертификата. */
export interface InnerAppBranchCertificate {
  username: string;
  first_name?: string;
  last_name?: string;
  middle_name?: string;
  [field: string]: unknown;
}

/**
 * Открытая карточка участка — те же поля, что ядро показывает пайщику в
 * реестре участков (`getBranches` с селектором пайщика): реквизиты
 * организации участка, ФИО председателя и доверенных, число пайщиков,
 * приватность и доступность выбора. Имена председателя и доверенных в
 * открытую часть не входят — только их сертификаты.
 */
export interface InnerAppBranchCard {
  coopname: string;
  braname: string;
  short_name: string;
  full_name: string;
  fact_address: string;
  trustee_certificate: InnerAppBranchCertificate | null;
  trusted_certificates: InnerAppBranchCertificate[];
  participants_count: number;
  is_private: boolean;
  is_available: boolean;
  [field: string]: unknown;
}

export interface IAppBranchCardPort {
  /**
   * Создаёт карточку участка. `false` — карточка уже есть (повтор события):
   * ядро её не перезаписывает. Отказ — участка нет в цепи либо председатель
   * в цепи другой.
   */
  create(packageId: string, coopname: string, input: InnerAppBranchCardInput): Promise<boolean>;

  /**
   * Открытые карточки участков кооператива (решение владельца 03.12.2026).
   * `username` — пайщик, для которого приложение строит страницу: по нему
   * ядро считает доступность выбора приватного участка. Участок, карточку
   * которого ядро ещё не собрало, в список не входит.
   */
  list(packageId: string, coopname: string, username?: string): Promise<InnerAppBranchCard[]>;
}

export const APP_BRANCH_CARD_PORT = Symbol.for('Innercoop.CorePort.AppBranchCard');
