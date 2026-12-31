import { Workflows } from '@coopenomics/notifications';
import { CAPITAL_PROJECT_ROOMS_METHODS } from './capital-project-rooms.remote';
import { COOP_CREDENTIAL_METHODS } from './coop-credential.remote';
import { MEMBER_IDENTITY_METHODS } from './member-identity.remote';
import { MARKETPLACE_REMOTE_PORTS } from './marketplace.remote';
import { EDUBRIDGE_REMOTE_PORTS } from './edubridge.remote';
import { CAPITAL_REMOTE_PORTS } from './capital.remote';
import { SBERKASSA_REMOTE_PORTS } from './sberkassa.remote';
import { LEGACY_DATA_METHODS } from './legacy-data.catalog';

/**
 * Каталог портов ядра, открытых приложениям каталога по сети (487-17).
 *
 * Белый список сознательный: открыт не весь `@coopenomics/innercoop`, а порты
 * и методы, которые переживают границу процесса — принимают и отдают данные,
 * без объектов с методами и без закрытых ключей (см. 487-19). Порт вносится
 * в каталог отдельным решением, вместе с проверкой, что его методы асинхронны.
 *
 * Имя порта — то, что приложение пишет в манифесте (`coopenomics.ports`) и в
 * адресе вызова `POST /v1/internal/ports/:port/:method`.
 */
export const REMOTE_PORTS = {
  /** Документы: сформировать по шаблону, найти, проверить подпись, собрать агрегат, запросить у партнёра и удостоверить ключом кооператива. */
  document: ['generate', 'getByHash', 'validateSigned', 'buildAggregate', 'fetchFromPeer', 'countersignAsCoop'],
  /** Реквизиты кооператива узла. */
  cooperativeVars: ['get'],
  /** Опознание пайщика по токену доступа — вместо секрета ядра в контейнере. */
  accessToken: ['identify'],
  /**
   * Учётные записи пайщиков: отображаемое имя, учётная запись и перечень с
   * личными данными (ФИО, тип, статус членства, дата рождения). Перечень
   * открыт 30.11.2026 словом владельца для выноса «Рассылок» (487-42);
   * председатель видит право в согласии при установке.
   */
  account: ['getDisplayName', 'getAccount', 'getAccounts'],
  /**
   * Уведомления: письмо пайщику и состояние доставки. Сценарий письма —
   * только из {@link REMOTE_NOTIFICATION_WORKFLOWS}: служебные сценарии ядра
   * (вход, подписи, решения совета) приложению недоступны.
   */
  notification: ['notifyUser', 'notifyEmail', 'getDeliveries'],
  /**
   * Справочник пользователей: кто председатель, кто в совете; пайщик по
   * идентификатору учётки CoopID — «Карта кооператора» сопоставляет
   * уведомление сети с пайщиком (487-41).
   */
  userDirectory: ['findByRoles', 'findBySubject', 'findByUsername'],
  /**
   * Сигнал живого обновления экранов приложения (487-39, слово владельца
   * 30.11.2026): «таблица изменилась», без данных строки. Стол передаёт его
   * рамке приложения, рамка перечитывает экран.
   */
  liveFeed: ['publish'],
  /**
   * Тема шины событий узла `chain` — действия и изменения таблиц цепи
   * кооператива (487-42). У темы нет методов по сети: это право читать поток
   * Redis `bus:<кооператив>:chain`. Оно стоит в заявке рядом с портами и
   * проходит то же согласие председателя; роль Redis с этим правом заводит
   * оркестратор.
   */
  'events.chain': [],
  /**
   * Тема шины событий узла `core` — события ядра кооператива (487-42). Право
   * читать поток Redis `bus:<кооператив>:core`, без методов по сети; согласие и
   * роль Redis — как у `events.chain`.
   */
  'events.core': [],
  /**
   * Цепь кооператива: запись действий и чтение таблиц. `transact` — действия из заявки пакета; подписывает ядро ключом
   * узла, ключ приложению не передаётся. Чтение таблиц — без ограничений
   * заявки: данные цепи открыты.
   */
  // `getAllRows` — малые таблицы настроек (участки, периоды, экономика);
  // растущие таблицы читаются по индексу — `queryRows` (03.12.2026, 487-46).
  chain: ['transact', 'getSingleRow', 'queryRows', 'getAllRows'],
  /**
   * Ключи и адреса внешней службы контура (02.12.2026, 487-42). Порт на
   * службу свой: в согласии председатель видит каждую службу отдельно. Ядро
   * дополнительно сверяет пакет со списком разрешённых служб
   * (`integration-settings-innercoop.adapter.ts`).
   */
  'integration.matrix': ['get'],
  /** Адрес и ключи LiveKit — токены звонков и агент-секретарь; правила — как у `integration.matrix`. */
  'integration.livekit': ['get'],
  /** Ключ, адрес и модель Whisper сервиса OpenAI — расшифровка звонков; правила — как у `integration.matrix`. */
  'integration.openai': ['get'],
  /** Реквизиты клиента card.coop в CoopID кооператива — «Карта кооператора» (487-41). */
  'integration.cardcoop_client': ['get'],
  /** Ключ и адрес геокодера — координаты пунктов выдачи «Стола заказов» (487-46). */
  'integration.geocoder': ['get'],
  /** Токен GitHub — синхронизация коммитов и репозиториев «Благороста» (487-45). */
  'integration.github': ['get'],
  /**
   * Яндекс Карты в рамке приложения (04.12.2026, 487-46): ядро открывает
   * странице рамки домены JS API Яндекс Карт, стол передаёт ей ключ карт
   * кооператива командой `init`. Методов у порта нет — право касается рамки,
   * а не бэкенда (`app-frame-capabilities.service.ts`).
   */
  'maps.yandex': [],
  /**
   * Подпись своих документов без окна стола (04.12.2026, 487-46). Право рамки:
   * стол подписывает ключом пайщика сразу, если документ сформировало ядро и
   * его шаблон пакет объявил своим; документы ядра и других приложений — в
   * окне всегда (`app-silent-sign.service.ts`). Методов у порта нет.
   */
  'documents.sign': [],
  /**
   * Камера для сканирования кодов (04.12.2026, 487-46). Право рамки:
   * изолированной рамке браузер камеру не даёт, поэтому по команде моста
   * `scan` камеру открывает стол в своём окне и возвращает рамке только
   * распознанный код. Методов у порта нет.
   */
  'device.camera': [],
  /**
   * Комнаты проектов Благороста для «Стола связи» в приложении (02.12.2026,
   * 487-42): допуск к проекту, право читать переписку проекта, адрес комнаты
   * проекта и привязка пайщика к Matrix — Благоросту.
   */
  capitalProjectRooms: CAPITAL_PROJECT_ROOMS_METHODS,
  /**
   * Публичные адреса узла: стол пайщика и API (02.12.2026, 487-42). Из них
   * приложение собирает ссылки в письмах и ленте календаря. Адреса несекретны.
   */
  node: ['urls', 'settings'],
  /**
   * Реестр доверенностей кооператива (03.12.2026, 487-43). Реестр и сквозной
   * номер ведёт ядро; приложение сообщает о доверенностях своего типа и
   * читает только их. Типы пакета — `POWER_OF_ATTORNEY_TYPES` ядра.
   */
  powersOfAttorney: ['nextNumber', 'register', 'resolve', 'list'],
  /**
   * Карточка кооперативного участка (03.12.2026, 487-43): ядро сверяет участок
   * и председателя с цепью и собирает карточку из реквизитов кооператива.
   * Открыт только «Кооперативному участку».
   */
  branchCard: ['create', 'list'],
  // Установлено ли расширение кооператива: «Робот совета» показывает решения
  // только установленных расширений. Конфиг расширения не отдаётся — в нём бывают ключи.
  extensionConfig: ['isEnabled'],
  /**
   * Ключ заверения кооператива (03.12.2026, 487-41): сеть, цепочка признания,
   * ключ разрешения из цепи, подпись документа сети карт и публикация ключа
   * уведомлений сети. Подписывает ядро, ключ приложению не передаётся; круг
   * пакетов ограничивает `coop-credential.remote.ts`.
   */
  coopCredential: COOP_CREDENTIAL_METHODS,
  /**
   * Анкета пайщика целиком: паспорт, адрес, реквизиты (487-41). Председатель
   * видит право в согласии отдельно от `account`; круг пакетов ограничивает
   * `member-identity.remote.ts`.
   */
  identity: MEMBER_IDENTITY_METHODS,
  /**
   * Порты «Стола заказов» (03.12.2026, 487-46): касса, кошельки, программы,
   * участки, расходы, данные пайщика. Закреплены за пакетом «Стола заказов» —
   * `marketplace.remote.ts`.
   */
  ...MARKETPLACE_REMOTE_PORTS,
  /**
   * Порты «Стола образования» (487-44): назначаемые роли, возврат из кошелька,
   * платежи шлюза, одобрения председателя и пояснение отказа решения совета.
   * Закреплены за пакетом `@voskhod/edubridge` — `edubridge.remote.ts`.
   */
  ...EDUBRIDGE_REMOTE_PORTS,
  /**
   * Порты «Благороста» (487-45): кандидаты, программные кошельки, журнал
   * мутаций, ожидание дельты цепи, свободные решения и правила отслеживания.
   * Закреплены за пакетом `@voskhod/capital` — `capital.remote.ts`.
   */
  ...CAPITAL_REMOTE_PORTS,
  /**
   * Порты «Сберкассы»: поиск ожидающих входящих платежей, подтверждение
   * оплаты и сигнал шлюзу. Закреплены за `@voskhod/sberkassa` —
   * `sberkassa.remote.ts`.
   */
  ...SBERKASSA_REMOTE_PORTS,
  /**
   * Перенос данных снятого расширения «Благорост» (487-45): 34 таблицы
   * `capital_*` и конфиг строки `capital` с перешифровкой токена GitHub.
   * Только для пакета-наследника `@voskhod/capital`.
   */
  'legacyData.capital': LEGACY_DATA_METHODS,
  /** Вызов @ai по @упоминанию из комментариев изолированных приложений (только read-only). */
  aiAssistant: ['invokeMention'],
  /**
   * Репликация каталогов и список соседей Федерации v4.0 (`FEDERATION_SYNC_PORT`,
   * 99D-4): публикация обезличенных изменений в `intercoop_changelog` и чтение
   * активных рёбер без доступа к ключам узла.
   */
  'federation.sync': ['publishChange', 'listPeers'],
  /**
   * Маршрутизация и двухфазный каскадный резерв Федерации v4.0 (`FEDERATION_ROUTE_PORT`,
   * 99D-4): `reserve → HoldTicket → commit / release` и адресные команды по
   * графу без прямого выхода контейнера к чужим узлам.
   */
  'federation.route': ['reserve', 'commit', 'release', 'sendCommand'],
  /**
   * Он-чейн учёт обязательств и курсы конвертации Федерации v4.0 (`FEDERATION_CLEARING_PORT`,
   * 99D-4): запись обязательств по ребру, чтение остатков и котировок валют.
   */
  'federation.clearing': ['recordObligation', 'getEdgeBalance', 'getConversionRate'],
} as const;

/** Порт реестра доверенностей. */
export const POWERS_OF_ATTORNEY_REMOTE_PORT = 'powersOfAttorney';

/** Порт карточки кооперативного участка. */
export const BRANCH_CARD_REMOTE_PORT = 'branchCard';

/** Префикс имени порта ключей внешней службы. */
export const INTEGRATION_PORT_PREFIX = 'integration.';

/**
 * Сценарии уведомлений, которые приложение вправе отправить. Только письма,
 * текст которых пишет кооператив: приложение не выдаст своё письмо за код
 * входа или документ на подпись. Новый сценарий вносится отдельным решением.
 */
export const REMOTE_NOTIFICATION_WORKFLOWS: ReadonlySet<string> = new Set([
  Workflows.BirthdayGreeting.id,
  Workflows.InformationalMailing.id,
]);

/**
 * Сценарии писем, которые сверх общего списка отправляет конкретный пакет:
 * письмо о событии календаря — только «Стол связи», чей календарь его и
 * порождает (02.12.2026, 487-42).
 */
export const PACKAGE_NOTIFICATION_WORKFLOWS: Readonly<Record<string, ReadonlySet<string>>> = {
  '@voskhod/chatcoop': new Set([
    Workflows.ChatCoopCalendarEventCreated.id,
    Workflows.ChatCoopCalendarEventUpdated.id,
    Workflows.ChatCoopInviteCreated.id,
  ]),
  // Письма собраний и доверенных лиц участка — «Кооперативный участок» (03.12.2026, 487-43).
  '@voskhod/ku': new Set([
    Workflows.BranchVotingStarted.id,
    Workflows.BranchMeetingReminder.id,
    Workflows.BranchTrustedRequested.id,
    Workflows.BranchTrustedResolved.id,
  ]),
  // Письма «Стола заказов» — заказы, приёмка, выдача, возвраты, выплаты (03.12.2026, 487-46).
  '@voskhod/marketplace': new Set([
    Workflows.MarketplaceAidCouncilDecided.id,
    Workflows.MarketplaceAidPayoutConfirmed.id,
    Workflows.MarketplaceAplReceptionCancelledBySupplier.id,
    Workflows.MarketplaceAplSupplierSignRequest.id,
    Workflows.MarketplaceCashierNewPayment.id,
    Workflows.MarketplaceInvestPropertyDecided.id,
    Workflows.MarketplaceInvestPropertySubmitted.id,
    Workflows.MarketplaceInvestReturned.id,
    Workflows.MarketplaceIssuanceCloseReminder.id,
    Workflows.MarketplaceIssuanceDecided.id,
    Workflows.MarketplaceNewOrderForSupplier.id,
    Workflows.MarketplaceNewSupplierRequest.id,
    Workflows.MarketplaceOfferApproved.id,
    Workflows.MarketplaceOfferOnModeration.id,
    Workflows.MarketplaceOfferRejected.id,
    Workflows.MarketplaceOrderDeclinedBySupplier.id,
    Workflows.MarketplaceOrderReady.id,
    // Отказ от получения по сроку хранения на участке выдачи (08.12.2026, 99D-39).
    Workflows.MarketplaceOrderRefusedAtBranch.id,
    Workflows.MarketplaceReturnClaimDecided.id,
    Workflows.MarketplaceReturnClaimFinalized.id,
    Workflows.MarketplaceReturnClaimSubmitted.id,
    Workflows.MarketplaceReturnCouncilDecided.id,
    Workflows.MarketplaceReviewInvite.id,
    Workflows.MarketplaceSecurePartCharged.id,
    Workflows.MarketplaceSupplierApproved.id,
    Workflows.MarketplaceSupplierClaimIssued.id,
    Workflows.MarketplaceSupplierPaymentConfirmed.id,
    Workflows.MarketplaceSupplierPaymentDeclined.id,
  ]),
  // Письма «Стола образования» — выдача и продление доступа, решение совета по взносу РИД (487-44).
  '@voskhod/edubridge': new Set([
    Workflows.EdubridgeAccessExpiring.id,
    Workflows.EdubridgeAccessGranted.id,
    Workflows.EdubridgeAccessNeedsAttention.id,
    Workflows.EdubridgeRidCouncilApproved.id,
  ]),
  // Письма «Благороста» — имущественный паевой взнос (487-45) и приглашения/роли в проектах (0C1-23).
  '@voskhod/capital': new Set([
    Workflows.CapitalPropertyStatementApproved.id,
    Workflows.CapitalPropertyAccepted.id,
    Workflows.CapitalProjectInvitationCreated.id,
    Workflows.CapitalProjectInvitationDeclined.id,
    Workflows.CapitalProjectRoleAssigned.id,
  ]),
};

/** Вправе ли пакет отправить письмо по сценарию. */
export function isWorkflowAllowed(packageId: string, workflow: string): boolean {
  if (REMOTE_NOTIFICATION_WORKFLOWS.has(workflow)) return true;
  return Object.prototype.hasOwnProperty.call(PACKAGE_NOTIFICATION_WORKFLOWS, packageId) && PACKAGE_NOTIFICATION_WORKFLOWS[packageId].has(workflow);
}

/** Имя удалённого порта. */
export type RemotePortName = keyof typeof REMOTE_PORTS;

/** Имена удалённых портов — для проверки заявки. */
export const REMOTE_PORT_NAMES: ReadonlySet<string> = new Set(Object.keys(REMOTE_PORTS));

/** Право, которым председатель разрешает приложению запрашивать подпись пайщика. */
export const MEMBER_TRANSACT_PORT = 'memberTransact';

/**
 * Имена, которые согласие председателя выдаёт приложению: порты ядра и право
 * команды моста `transact`. Команду исполняет стол от имени пайщика, бэкенд
 * приложения её не вызывает, поэтому в REMOTE_PORTS её нет. До 03.12.2026
 * разбор согласия сверялся только с портами, право выпадало, и ядро отклоняло
 * поручения членов совета «Роботу совета» (487-49, testnet).
 */
export const GRANTABLE_PORT_NAMES: ReadonlySet<string> = new Set([...REMOTE_PORT_NAMES, MEMBER_TRANSACT_PORT]);
