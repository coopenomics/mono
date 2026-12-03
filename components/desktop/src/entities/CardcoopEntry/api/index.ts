import axios from 'axios';
import { env } from 'src/shared/config';
import { currentLocale } from 'src/shared/i18n';

/**
 * Вход по карте кооператора на экранах до входа (487-41, 03.12.2026).
 *
 * Операции входа — у приложения каталога @voskhod/cardcoop: ядро их больше
 * не обслуживает, и в типах SDK (генератор строит их по схеме ядра) их нет. Стол
 * зовёт приложение через общий адрес GraphQL узла — шлюз объединяет схемы
 * ядра и приложений. Тип ответа описан здесь же, рядом с запросом.
 *
 * Приложение не установлено — поля нет в схеме, шлюз отвечает ошибкой
 * проверки запроса. Для кнопки входа это значит «вход по карте недоступен».
 */

/** Состояние быстрой регистрации по карте: имена членов перечисления `CardcoopEntryStatus`. */
export const CardcoopEntryStatus = {
  Started: 'Started',
  AwaitingConsent: 'AwaitingConsent',
  ProfileReady: 'ProfileReady',
  Denied: 'Denied',
  Expired: 'Expired',
  Failed: 'Failed',
} as const;
export type CardcoopEntryStatus = (typeof CardcoopEntryStatus)[keyof typeof CardcoopEntryStatus];

/** Членство карты в другом кооперативе — источник анкеты. */
export interface ICardcoopEntryMembership {
  coopname: string;
  displayName: string;
  memberSince: string | null;
}

/** Сессия входа по карте. */
export interface ICardcoopEntry {
  id: string;
  /** `Member` — карта опознала пайщика, `Candidate` — человека без учётной записи. */
  outcome: 'Member' | 'Candidate';
  status: CardcoopEntryStatus;
  cardNumber: string | null;
  username: string | null;
  memberships: ICardcoopEntryMembership[];
  networkUrl: string;
}

/** Анкета из другого кооператива для предзаполнения формы вступления. */
export interface ICardcoopEntryProfile {
  subjectType: string;
  profile: Record<string, unknown>;
}

/** Отказ сервера в форме, которую читает `FailAlert`: список ошибок в `errors`. */
export class CardcoopRequestError extends Error {
  constructor(readonly errors: Array<{ message: string }>) {
    super(errors.map((error) => error.message).join('; '));
  }
}

const ENTRY_FIELDS = 'id outcome status cardNumber username memberships { coopname displayName memberSince } networkUrl';

async function request<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { data } = await axios.post<{ data?: T; errors?: Array<{ message: string }> }>(
    `${env.BACKEND_URL}/v1/graphql`,
    { query, variables },
    // Приложение переводит отказы на язык запроса, как и ядро.
    { headers: { 'Content-Type': 'application/json', 'Accept-Language': currentLocale() } },
  );
  if (data.errors?.length) throw new CardcoopRequestError(data.errors);
  if (!data.data) throw new CardcoopRequestError([{ message: 'empty response' }]);
  return data.data;
}

/**
 * Включён ли вход по карте в этом кооперативе. Приложение не установлено,
 * выключено или не ответило — вход недоступен: кнопку экран не показывает.
 */
async function isAvailable(): Promise<boolean> {
  try {
    const { cardcoopEntryAvailable } = await request<{ cardcoopEntryAvailable: boolean }>('query { cardcoopEntryAvailable }');
    return Boolean(cardcoopEntryAvailable);
  } catch {
    return false;
  }
}

/** Сессия входа по её идентификатору из адреса возврата сети. */
async function getEntry(entryId: string): Promise<ICardcoopEntry> {
  const { cardcoopEntry } = await request<{ cardcoopEntry: ICardcoopEntry }>(
    `query ($data: CardcoopEntryInput!) { cardcoopEntry(data: $data) { ${ENTRY_FIELDS} } }`,
    { data: { entry_id: entryId } },
  );
  return cardcoopEntry;
}

/** Запросить анкету у кооператива-источника; держатель подтверждает перенос в сети карт. */
async function requestDisclosure(entryId: string, fromCoopname: string): Promise<ICardcoopEntry> {
  const { cardcoopRequestEntryDisclosure } = await request<{ cardcoopRequestEntryDisclosure: ICardcoopEntry }>(
    `mutation ($data: CardcoopRequestEntryDisclosureInput!) { cardcoopRequestEntryDisclosure(data: $data) { ${ENTRY_FIELDS} } }`,
    { data: { entry_id: entryId, from_coopname: fromCoopname } },
  );
  return cardcoopRequestEntryDisclosure;
}

/** Забрать готовую анкету: сервер отдаёт её один раз. */
async function takeProfile(entryId: string): Promise<ICardcoopEntryProfile> {
  const { cardcoopTakeEntryProfile } = await request<{ cardcoopTakeEntryProfile: ICardcoopEntryProfile }>(
    'mutation ($data: CardcoopEntryInput!) { cardcoopTakeEntryProfile(data: $data) { subjectType profile } }',
    { data: { entry_id: entryId } },
  );
  return cardcoopTakeEntryProfile;
}

/** Начало входа по карте: стол уводит браузер на публичный адрес приложения. */
function startUrl(): string {
  return `${env.BACKEND_URL.replace(/\/+$/, '')}/v1/extensions/cardcoop/entry/start`;
}

export const cardcoopEntryApi = { isAvailable, getEntry, requestDisclosure, takeProfile, startUrl };
