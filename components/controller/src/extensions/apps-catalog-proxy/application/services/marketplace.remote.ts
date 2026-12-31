import { Inject, Injectable } from '@nestjs/common';
import { DomainError, EXTENSION_REPOSITORY, type ExtensionDomainRepository } from '@coopenomics/extension-kit';
import {
  AGREEMENT_CATALOG_PORT,
  BRANCH_PORT,
  COOPERATIVE_LOGO_PORT,
  COUNCIL_PORT,
  DOCUMENT_APPROVAL_PORT,
  DOCUMENT_PORT,
  EXPENSE_CHASSIS_PORT,
  FILE_STORAGE_PORT,
  LEDGER2_HISTORY_PORT,
  ORGANIZATION_PORT,
  PAYMENT_DESK_PORT,
  PAYMENT_METHOD_PORT,
  POWERS_OF_ATTORNEY_PORT,
  PROGRAM_AGREEMENT_PORT,
  SOVIET_ROBOT_PORT,
  USER_AVATAR_PORT,
  USER_CERTIFICATE_PORT,
  USER_DATA_PORT,
  USER_WALLET_PORT,
  VERIFICATION_PORT,
  type IAgreementCatalogPort,
  type IBranchPort,
  type ICooperativeLogoPort,
  type ICouncilPort,
  type IDocumentApprovalPort,
  type IDocumentPort,
  type IExpenseChassisPort,
  type IFileStoragePort,
  type InnerFileStorageBucketSpec,
  type ILedger2HistoryPort,
  type InnerLedger2HistoryFilter,
  type IOrganizationPort,
  type IPaymentDeskPort,
  type IPaymentMethodPort,
  type IPowersOfAttorneyPort,
  type IProgramAgreementPort,
  type IProgramWalletPort,
  type ISovietRobotPort,
  type IUserAvatarPort,
  type IUserCertificatePort,
  type IUserDataPort,
  type IVerificationPort,
} from '@coopenomics/innercoop';

/**
 * Порты ядра для «Стола заказов» в своём контейнере (03.12.2026, 487-46).
 *
 * Вынос идёт один к одному: код сервисов приложения зовёт те же порты
 * `@coopenomics/innercoop`, что расширение в монолите, а сетевые адаптеры
 * приложения пересылают вызов сюда. Имя порта — то, что пакет пишет в
 * манифесте; методы совпадают с методами интерфейса, поэтому адаптер
 * приложения не переводит имена.
 *
 * Порты дают доступ к деньгам и подписи: касса и выплаты, кошельки, история
 * ledger2, подпись соглашения программы, данные пайщика. Поэтому они закреплены
 * за пакетами {@link MARKETPLACE_REMOTE_PACKAGES}: приложение, просто заявившее
 * порт, вызова не получит.
 */
export const MARKETPLACE_REMOTE_PORTS = {
  /** Справочник соглашений кооператива. */
  agreementCatalog: ['getAgreementById'],
  /** Кооперативные участки из цепи. */
  branch: ['getBranch', 'getBranches'],
  /** Логотип кооператива для витрины и документов. */
  cooperativeLogo: ['getLogoUrl', 'remove', 'upload'],
  /** Программы ЦПП кооператива, соглашения о них и решения совета. */
  council: ['ensureProgram', 'getCoagreement', 'getDecisions', 'getPrograms'],
  /** Утверждена ли советом редакция документа шага онбординга и предложение шага. */
  documentApproval: ['isStepApproved', 'proposeOnboardingStep'],
  /** Данные документа для генератора по номеру шаблона (порт документов, метод `saveData`). */
  documentData: ['saveData'],
  /** Шасси расходов: планы участков, сметы программ, реквизиты, привязка к предложению совета. */
  expenseChassis: ['attachPlanToProposal', 'listPlans', 'listProposalsByOwner', 'readProposalByHash', 'snapshotRequisites', 'validateRequisites'],
  /** История ledger2: счета, кошельки, операции. */
  ledger2History: ['getAccounts', 'getHistory', 'getWallets'],
  /** Реквизиты организации-пайщика. */
  organization: ['findByUsername'],
  /** Касса кооператива: платежи и заявки на выплату. */
  paymentDesk: [
    'confirmers',
    'createSystemOutgoingPayment',
    'declinePayoutRequest',
    'dropPayoutRequest',
    'getPayments',
    'getPayoutRequest',
    'registerPayoutRequest',
    'releasePayoutRequest',
    'setPaymentStatus',
  ],
  /** Способы оплаты пайщика. */
  paymentMethod: ['get', 'list'],
  /** Полномочия кооператива с истёкшим сроком (порт доверенностей ядра). */
  coopAuthorities: ['listLapsedAuthorities'],
  /** Подпись соглашения о программе ЦПП. */
  programAgreement: ['findProgramSignature', 'signProgramAgreement'],
  /** «Робот совета»: решения совета по запросу; без приложения робота — ручной путь. */
  sovietRobot: ['isEnabled', 'requestDecision'],
  /** Аватар пайщика. */
  userAvatar: ['getAvatarUrl', 'getAvatarUrls'],
  /** Сертификат пайщика: ФИО и реквизиты для документов. */
  userCertificate: ['getCertificateByUsername'],
  /** Данные пайщика по ключу (настройки поставщика, адреса). */
  userData: ['get', 'save'],
  /** Кошельки программ пайщика. */
  userWallet: ['findByUsername', 'findByWallet', 'findByWalletAndUsername'],
  /** Обязательная верификация личности перед действием. */
  verification: ['checkRequired'],
  /**
   * Фотографии предложений и гарантийных возвратов. Первый аргумент — правила
   * хранилища; ядро принимает только свои ({@link MARKETPLACE_BUCKETS}), тело
   * файла приходит строкой base64.
   */
  fileStorage: ['put', 'getReadUrl', 'delete', 'head'],
  /** Настройки и отметки подключения советом — своя строка реестра расширений узла. */
  extensionRow: ['findByName', 'patchConfig', 'ensure', 'migrate'],
} as const;

export type MarketplaceRemotePortName = keyof typeof MARKETPLACE_REMOTE_PORTS;

const MB = 1024 * 1024;
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Правила хранилищ «Стола заказов» — те же, что объявлены `@UseBucket` у
 * сервисов изображений. Ядро держит их у себя: приложение не расширит себе
 * предел размера и виды файлов.
 */
export const MARKETPLACE_BUCKETS: readonly InnerFileStorageBucketSpec[] = [
  {
    name: 'stol-zakazov:images',
    maxBytes: 10 * MB,
    allowedMime: IMAGES,
    metadataSchema: { ownerAccount: 'required', coopname: 'required' },
    defaultUrlTtlSeconds: 600,
  },
  {
    name: 'stol-zakazov:images',
    maxBytes: 10 * MB,
    allowedMime: IMAGES,
    metadataSchema: { ownerAccount: 'required', orderId: 'required', claimId: 'required' },
    defaultUrlTtlSeconds: 600,
  },
];

/** Правила хранилища обложек курсов «Стола образования» (487-44). */
export const EDUBRIDGE_BUCKETS: readonly InnerFileStorageBucketSpec[] = [
  {
    name: 'edubridge:images',
    maxBytes: 10 * MB,
    allowedMime: IMAGES,
    metadataSchema: { ownerAccount: 'required', coopname: 'required' },
    defaultUrlTtlSeconds: 600,
  },
];

const CAPITAL_FILES_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/xml',
  'text/xml',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
] as const;

/** Правила хранилища файлов-артефактов и комментариев «Благороста» (487-45). */
export const CAPITAL_BUCKETS: readonly InnerFileStorageBucketSpec[] = [
  {
    name: 'capital:files',
    maxBytes: 25 * MB,
    allowedMime: CAPITAL_FILES_MIME,
    metadataSchema: { ownerAccount: 'required', coopname: 'required' },
    defaultUrlTtlSeconds: 3600,
  },
];

/** Корзины хранилища, разрешённые каждому пакету. */
const BUCKETS_BY_PACKAGE: Readonly<Record<string, readonly InnerFileStorageBucketSpec[]>> = {
  '@voskhod/marketplace': MARKETPLACE_BUCKETS,
  '@voskhod/edubridge': EDUBRIDGE_BUCKETS,
  '@voskhod/capital': CAPITAL_BUCKETS,
};

/** Имя строки «Стола заказов» в реестре расширений узла. */
export const MARKETPLACE_EXTENSION_ROW = 'market';

/** Имя строки «Стола образования» в реестре расширений узла (487-44). */
export const EDUBRIDGE_EXTENSION_ROW = 'edubridge';

/** Имя строки «Благороста» в реестре расширений узла (487-45). */
export const CAPITAL_EXTENSION_ROW = 'capital';

/** Строка реестра расширений, разрешённая каждому пакету. */
export const EXTENSION_ROW_BY_PACKAGE: Readonly<Record<string, string>> = {
  '@voskhod/marketplace': MARKETPLACE_EXTENSION_ROW,
  '@voskhod/edubridge': EDUBRIDGE_EXTENSION_ROW,
  '@voskhod/capital': CAPITAL_EXTENSION_ROW,
  '@voskhod/sberkassa': 'sberkassa',
};

/** Пакеты, которым ядро отвечает на порты «Стола заказов». */
export const MARKETPLACE_REMOTE_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/marketplace']);

/** Общие порты программ, открытые также «Столу образования» (487-44). */
export const EDUBRIDGE_SHARED_REMOTE_PORTS: ReadonlySet<MarketplaceRemotePortName> = new Set([
  'council',
  'expenseChassis',
  'ledger2History',
  'programAgreement',
  'userAvatar',
  'userCertificate',
  'userData',
  'userWallet',
  'fileStorage',
  'extensionRow',
]);

/** Общие порты программ, открытые также «Благоросту» (487-45). */
export const CAPITAL_SHARED_REMOTE_PORTS: ReadonlySet<MarketplaceRemotePortName> = new Set([
  'council',
  'documentApproval',
  'documentData',
  'expenseChassis',
  'ledger2History',
  'programAgreement',
  'userAvatar',
  'userCertificate',
  'userData',
  'userWallet',
  'fileStorage',
  'extensionRow',
]);

/** Общие порты, открытые «Сберкассе» (13F-1): способы оплаты пайщика. */
export const SBERKASSA_SHARED_REMOTE_PORTS: ReadonlySet<MarketplaceRemotePortName> = new Set([
  'paymentMethod',
]);

/** Вправе ли пакет вызывать указанный порт. */
function isPackageAllowedForPort(packageId: string, port: MarketplaceRemotePortName): boolean {
  if (MARKETPLACE_REMOTE_PACKAGES.has(packageId)) return true;
  if (packageId === '@voskhod/edubridge' && EDUBRIDGE_SHARED_REMOTE_PORTS.has(port)) return true;
  if (packageId === '@voskhod/sberkassa' && SBERKASSA_SHARED_REMOTE_PORTS.has(port)) return true;
  return packageId === '@voskhod/capital' && CAPITAL_SHARED_REMOTE_PORTS.has(port);
}

export function isMarketplaceRemotePort(port: string): port is MarketplaceRemotePortName {
  return Object.prototype.hasOwnProperty.call(MARKETPLACE_REMOTE_PORTS, port);
}

/** Правила хранилища из запроса — только совпадающие с правилами ядра для данного пакета. */
function bucketSpec(packageId: string, raw: unknown): InnerFileStorageBucketSpec {
  const allowed = BUCKETS_BY_PACKAGE[packageId] ?? [];
  const wanted = raw && typeof raw === 'object' ? canonical(raw) : '';
  const found = allowed.find((spec) => canonical(spec) === wanted);
  if (!found) throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_BUCKET_FORBIDDEN', { bucket: String((raw as { name?: unknown } | null)?.name ?? '') });
  return found;
}

/** JSON с ключами по порядку на всех уровнях: равные правила дают равные строки. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Строка реестра расширений — только своя для пакета. */
function ownRow(packageId: string, name: unknown): string {
  const expected = EXTENSION_ROW_BY_PACKAGE[packageId];
  if (!expected || name !== expected) throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_EXTENSION_ROW_FORBIDDEN', { extension: String(name) });
  return expected;
}

/** Строка ISO-даты из JSON обратно в `Date`; прочее — как есть. */
function reviveDate(value: unknown): unknown {
  return typeof value === 'string' && value !== '' ? new Date(value) : value;
}

/** Данные документа — метод `saveData` порта документов. */
function documentDataTarget(document: IDocumentPort) {
  return { saveData: (payload: Record<string, unknown>, registryId: number) => document.saveData(payload, registryId) };
}

/** История ledger2: фильтр несёт даты, по сети они приходят строками ISO. */
function ledger2HistoryTarget(ledger2History: ILedger2HistoryPort) {
  return {
    getAccounts: (coopname: string) => ledger2History.getAccounts(coopname),
    getWallets: (coopname: string) => ledger2History.getWallets(coopname),
    getHistory: (filter: InnerLedger2HistoryFilter) =>
      ledger2History.getHistory({
        ...filter,
        ...(filter?.dateFrom !== undefined ? { dateFrom: reviveDate(filter.dateFrom) as Date } : {}),
        ...(filter?.dateTo !== undefined ? { dateTo: reviveDate(filter.dateTo) as Date } : {}),
      }),
  };
}

/** Истёкшие полномочия — метод порта доверенностей ядра. */
function coopAuthoritiesTarget(powersOfAttorney: IPowersOfAttorneyPort) {
  return { listLapsedAuthorities: (coopname: string) => powersOfAttorney.listLapsedAuthorities(coopname) };
}

/** Аватары пайщиков: `Map` не сериализуется в JSON — отдаём объект, клиент собирает `Map` обратно. */
function userAvatarTarget(port: IUserAvatarPort) {
  return {
    getAvatarUrl: (username: string) => port.getAvatarUrl(username),
    getAvatarUrls: async (usernames: string[]) => Object.fromEntries(await port.getAvatarUrls(usernames)),
  };
}

type PutOptions = Parameters<ReturnType<IFileStoragePort['getBucket']>['put']>[2];

/** Хранилище по правилам ядра; тело файла приходит строкой base64. */
function fileStorageTarget(fileStorage: IFileStoragePort, packageId: string) {
  const bucket = (spec: unknown) => fileStorage.getBucket(bucketSpec(packageId, spec));
  return {
    put: (spec: unknown, key: string, body: string, opts: PutOptions) => bucket(spec).put(key, Buffer.from(String(body), 'base64'), opts),
    getReadUrl: (spec: unknown, key: string, opts?: { ttlSeconds?: number }) => bucket(spec).getReadUrl(key, opts),
    delete: (spec: unknown, key: string) => bucket(spec).delete(key),
    head: (spec: unknown, key: string) => bucket(spec).head(key),
  };
}

/** Своя строка реестра расширений пакета. */
function extensionRowTarget(extensions: ExtensionDomainRepository, packageId: string) {
  return {
    findByName: (name: unknown) => extensions.findByName(ownRow(packageId, name)),
    patchConfig: (name: unknown, patch: Record<string, unknown>) => extensions.patchConfig(ownRow(packageId, name), patch),
    // Новый узел: строки расширения нет — приложение создаёт её с настройками
    // по умолчанию; есть — возвращает как есть (установку ядро уже не ведёт).
    ensure: async (name: unknown, config: Record<string, unknown>, schemaVersion: number) =>
      (await extensions.findByName(ownRow(packageId, name))) ??
      extensions.create({ name: ownRow(packageId, name), enabled: true, config, schema_version: Number(schemaVersion) || 1 } as never),
    // Миграции настроек приложение применяет само; ядро хранит итог и номер версии.
    migrate: (name: unknown, config: Record<string, unknown>, schemaVersion: number) =>
      extensions.update({ name: ownRow(packageId, name), config, schema_version: Number(schemaVersion) } as never),
  };
}

@Injectable()
export class MarketplaceRemote {
  private readonly targets: Record<Exclude<MarketplaceRemotePortName, 'fileStorage' | 'extensionRow'>, object>;

  constructor(
    @Inject(AGREEMENT_CATALOG_PORT) agreementCatalog: IAgreementCatalogPort,
    @Inject(BRANCH_PORT) branch: IBranchPort,
    @Inject(COOPERATIVE_LOGO_PORT) cooperativeLogo: ICooperativeLogoPort,
    @Inject(COUNCIL_PORT) council: ICouncilPort,
    @Inject(DOCUMENT_APPROVAL_PORT) documentApproval: IDocumentApprovalPort,
    @Inject(DOCUMENT_PORT) document: IDocumentPort,
    @Inject(EXPENSE_CHASSIS_PORT) expenseChassis: IExpenseChassisPort,
    @Inject(LEDGER2_HISTORY_PORT) ledger2History: ILedger2HistoryPort,
    @Inject(ORGANIZATION_PORT) organization: IOrganizationPort,
    @Inject(PAYMENT_DESK_PORT) paymentDesk: IPaymentDeskPort,
    @Inject(PAYMENT_METHOD_PORT) paymentMethod: IPaymentMethodPort,
    @Inject(POWERS_OF_ATTORNEY_PORT) powersOfAttorney: IPowersOfAttorneyPort,
    @Inject(PROGRAM_AGREEMENT_PORT) programAgreement: IProgramAgreementPort,
    @Inject(SOVIET_ROBOT_PORT) sovietRobot: ISovietRobotPort,
    @Inject(USER_AVATAR_PORT) userAvatar: IUserAvatarPort,
    @Inject(USER_CERTIFICATE_PORT) userCertificate: IUserCertificatePort,
    @Inject(USER_DATA_PORT) userData: IUserDataPort,
    @Inject(USER_WALLET_PORT) userWallet: IProgramWalletPort,
    @Inject(VERIFICATION_PORT) verification: IVerificationPort,
    @Inject(FILE_STORAGE_PORT) private readonly fileStorage: IFileStoragePort,
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
  ) {
    this.targets = {
      agreementCatalog,
      branch,
      cooperativeLogo,
      council,
      documentApproval,
      documentData: documentDataTarget(document),
      expenseChassis,
      ledger2History: ledger2HistoryTarget(ledger2History),
      organization,
      paymentDesk,
      paymentMethod,
      coopAuthorities: coopAuthoritiesTarget(powersOfAttorney),
      programAgreement,
      sovietRobot,
      userAvatar: userAvatarTarget(userAvatar),
      userCertificate,
      userData,
      userWallet,
      verification,
    };
  }

  /**
   * Вызов порта программы от имени пакета. Метод уже сверен с
   * {@link MARKETPLACE_REMOTE_PORTS} и заявкой пакета (`RemotePortsService`).
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY` — пакет не допущен к порту.
   */
  async call(packageId: string, port: MarketplaceRemotePortName, method: string, args: unknown[]): Promise<unknown> {
    if (!isPackageAllowedForPort(packageId, port)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY', { package_id: packageId, port });
    }
    const target = (
      port === 'fileStorage'
        ? fileStorageTarget(this.fileStorage, packageId)
        : port === 'extensionRow'
          ? extensionRowTarget(this.extensions, packageId)
          : this.targets[port]
    ) as Record<string, (...a: unknown[]) => unknown>;
    return target[method](...args);
  }
}
