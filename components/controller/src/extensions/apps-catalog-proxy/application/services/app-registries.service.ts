import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainError, EXTENSION_REPOSITORY, TableStore, type ExtensionDomainRepository } from '@coopenomics/extension-kit';
import {
  parseFederationManifest,
  type AppFederationManifestDeclaration,
} from '@coopenomics/intercoop';
import {
  CHAIN_CHANGES_PORT,
  DOCUMENT_DECLARATION_PORT,
  InnerAccountType,
  ONBOARDING_COMPLETED_EVENT,
  ONBOARDING_STEP_REGISTRY_PORT,
  REGISTRATION_REGISTRY_PORT,
  ROLE_ASSIGNMENTS_PORT,
  type IChainChangesPort,
  type IDocumentDeclarationPort,
  type InnerAssignableRole,
  type InnerAttachedRole,
  type InnerChainChangesTable,
  type InnerDocumentApproval,
  type InnerDocumentKind,
  type InnerOnboardingDecisionKind,
  type InnerOnboardingGenerator,
  type InnerAgreementRegistration,
  type InnerDocumentDeclaration,
  type InnerIntakeFormRegistration,
  type InnerIntakeJsonSchema,
  type InnerOnboardingCompletedPayload,
  type InnerOnboardingStep,
  type InnerProgramRegistration,
  type InnerRolePermission,
  type IOnboardingStepRegistryPort,
  type IRegistrationRegistryPort,
  type IRoleAssignmentsPort,
} from '@coopenomics/innercoop';
import { APP_PORT_GRANT_STORE } from '../../infrastructure/database/apps-catalog-proxy-stores';
import { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import { HEIR_EXTENSIONS, heirExtensionOf } from './heir-extensions.catalog';
import { CatalogAppsStateService } from './catalog-apps-state.service';

export { heirExtensionOf };

type Declared<T> = Omit<T, 'extension_name'>;

/**
 * Что приложение объявляет в реестрах ядра (`coopenomics.coreRegistries`
 * манифеста): шаги подключения советом, документы кооператива, оферту и
 * программу во вступлении. Имя расширения ядро ставит само.
 */
export interface AppRegistries {
  onboardingSteps: Declared<InnerOnboardingStep>[];
  documents: Declared<InnerDocumentDeclaration>[];
  agreements: Array<Declared<Omit<InnerAgreementRegistration, 'resolve_doc_data_hash'>> & { doc_data_hash_config_key?: string }>;
  programs: Declared<InnerProgramRegistration>[];
  intakeForms: Declared<InnerIntakeFormRegistration>[];
  /** Таблицы цепи, по которым стол приложения обновляется живьём. */
  chainTables: InnerChainChangesTable[];
  /** Собственные назначаемые роли приложения на странице управления доступом (487-44). */
  assignableRoles: InnerAssignableRole[];
  /** Вклад приложения в общие роли платформы (кассир, бухгалтер, ревизор). */
  attachedRoles: InnerAttachedRole[];
  /** Декларация поддержки Федерации v4.0 (`coopenomics.federation`, 99D-4). */
  federation?: AppFederationManifestDeclaration;
}

/** Зарегистрированная связка `app → packageId` для федеративных приложений. */
export interface RegisteredFederationApp {
  packageId: string;
  federation: AppFederationManifestDeclaration;
}

const ACCOUNT_TYPES: ReadonlySet<string> = new Set(Object.values(InnerAccountType));
const DECISION_KINDS: ReadonlySet<string> = new Set<InnerOnboardingDecisionKind>(['SOVIET_DECISION', 'MEET_DECISION']);
const GENERATORS: ReadonlySet<string> = new Set<InnerOnboardingGenerator>(['free_decision', 'meet']);
const DOCUMENT_KINDS: ReadonlySet<string> = new Set<InnerDocumentKind>(['agreement', 'provision', 'form', 'service']);
const APPROVALS: ReadonlySet<string> = new Set<InnerDocumentApproval>(['required', 'none']);
const KEY = /^[a-z][a-z0-9_]{0,63}$/i;
const CHAIN_NAME = /^[a-z1-5.]{1,13}$/;

const str = (v: unknown, max = 512): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const id = (v: unknown): v is number => int(v) && v > 0;
const key = (v: unknown): v is string => typeof v === 'string' && KEY.test(v);
const oneOf = (v: unknown, allowed: ReadonlySet<string>): boolean => typeof v === 'string' && allowed.has(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const optStr = (v: unknown, max = 512): string | undefined => (str(v, max) ? v : undefined);
const accountTypes = (v: unknown): InnerAccountType[] => list(v).filter((t): t is InnerAccountType => oneOf(t, ACCOUNT_TYPES));
const keys = (v: unknown): string[] => list(v).filter(key);
const fields = (item: unknown): Record<string, unknown> => (item ?? {}) as Record<string, unknown>;
const texts = (...values: unknown[]): boolean => values.every((v) => str(v));

function onboardingStep(item: unknown): Declared<InnerOnboardingStep> | null {
  const v = fields(item);
  const valid = key(v.step_key) && key(v.vars_field) && int(v.order) && oneOf(v.event_type, DECISION_KINDS) && oneOf(v.generator, GENERATORS);
  if (!valid) return null;
  return {
    step_key: v.step_key as string,
    event_type: v.event_type as InnerOnboardingDecisionKind,
    vars_field: v.vars_field as string,
    generator: v.generator as InnerOnboardingGenerator,
    default_title: optStr(v.default_title),
    order: v.order as number,
  };
}

function document(item: unknown): Declared<InnerDocumentDeclaration> | null {
  const v = fields(item);
  if (!(id(v.registry_id) && int(v.order) && oneOf(v.kind, DOCUMENT_KINDS) && oneOf(v.approval, APPROVALS))) return null;
  return {
    registry_id: v.registry_id as number,
    kind: v.kind as InnerDocumentKind,
    approval: v.approval as InnerDocumentApproval,
    bundle: optStr(v.bundle, 64),
    vars_field: optStr(v.vars_field, 64),
    title: optStr(v.title),
    order: v.order as number,
  };
}

function agreement(item: unknown): AppRegistries['agreements'][number] | null {
  const v = fields(item);
  if (!(key(v.id) && id(v.registry_id) && key(v.agreement_type) && int(v.order) && texts(v.title, v.checkbox_text, v.link_text))) return null;
  return {
    id: v.id as string,
    registry_id: v.registry_id as number,
    agreement_type: v.agreement_type as string,
    title: v.title as string,
    checkbox_text: v.checkbox_text as string,
    link_text: v.link_text as string,
    applicable_account_types: accountTypes(v.applicable_account_types),
    order: v.order as number,
    ...(key(v.doc_data_hash_config_key) ? { doc_data_hash_config_key: v.doc_data_hash_config_key } : {}),
  };
}

function intakeForm(item: unknown): Declared<InnerIntakeFormRegistration> | null {
  const v = fields(item);
  const schema = v.schema && typeof v.schema === 'object' && !Array.isArray(v.schema) ? (v.schema as InnerIntakeJsonSchema) : null;
  if (!(key(v.id) && str(v.title, 256) && int(v.order) && schema)) return null;
  return {
    id: v.id as string,
    title: v.title,
    ...(optStr(v.description, 2048) ? { description: optStr(v.description, 2048) } : {}),
    schema,
    applicable_account_types: accountTypes(v.applicable_account_types),
    order: v.order as number,
  };
}

function program(item: unknown): Declared<InnerProgramRegistration> | null {
  const v = fields(item);
  if (!(key(v.key) && texts(v.title) && str(v.description, 4096) && int(v.order))) return null;
  return {
    key: v.key as string,
    title: v.title as string,
    description: v.description as string,
    image_url: optStr(v.image_url, 1024),
    requirements: optStr(v.requirements, 4096),
    applicable_account_types: accountTypes(v.applicable_account_types),
    agreement_ids: keys(v.agreement_ids),
    intake_form_ids: v.intake_form_ids === undefined ? undefined : keys(v.intake_form_ids),
    order: v.order as number,
  };
}

const ROLE_ACCESS: ReadonlySet<string> = new Set(['read', 'write']);
const ROLE_KEY = /^[a-z][a-z0-9_-]{0,63}$/i;
const RIGHT_TOKEN = /^[A-Za-z][A-Za-z0-9:_-]{1,80}$/;

function rolePermission(item: unknown): InnerRolePermission | null {
  const v = fields(item);
  if (!(str(v.title, 256) && oneOf(v.access, ROLE_ACCESS))) return null;
  const rights = list(v.rights).filter((r): r is string => typeof r === 'string' && RIGHT_TOKEN.test(r));
  if (rights.length === 0) return null;
  return { title: v.title, access: v.access as 'read' | 'write', rights };
}

function assignableRole(item: unknown): InnerAssignableRole | null {
  const v = fields(item);
  if (!(typeof v.key === 'string' && ROLE_KEY.test(v.key) && str(v.title, 128) && str(v.description, 512))) return null;
  const permissions = list(v.permissions).map(rolePermission).filter(present);
  if (permissions.length === 0) return null;
  return {
    key: v.key,
    title: v.title,
    description: v.description,
    permissions,
    ...(optStr(v.appTitle, 128) ? { appTitle: optStr(v.appTitle, 128) } : {}),
  };
}

function chainTable(item: unknown): InnerChainChangesTable | null {
  const v = fields(item);
  const name = (x: unknown): x is string => typeof x === 'string' && CHAIN_NAME.test(x);
  if (!(name(v.code) && name(v.table))) return null;
  return {
    code: v.code,
    table: v.table,
    ...(key(v.owner_field) ? { owner_field: v.owner_field } : {}),
    ...(v.staff_only === true ? { staff_only: true } : {}),
  };
}

function attachedRole(item: unknown): InnerAttachedRole | null {
  const v = fields(item);
  if (!(typeof v.key === 'string' && ROLE_KEY.test(v.key))) return null;
  const permissions = list(v.permissions).map(rolePermission).filter(present);
  if (permissions.length === 0) return null;
  const appTitle = optStr(v.appTitle, 128);
  return { key: v.key, permissions, ...(appTitle ? { appTitle } : {}) };
}

const present = <T>(v: T | null): v is T => v !== null;

/**
 * Разбор объявления из манифеста. Записи неверного вида отбрасываются:
 * опечатка в манифесте не должна стать шагом совета или офертой во
 * вступлении, которые никто не проверял. Пустое объявление — `null`.
 */
export function parseAppRegistries(raw: unknown): AppRegistries | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const federation = parseFederationManifest(v.federation);
  const collections = {
    onboardingSteps: list(v.onboardingSteps).map(onboardingStep).filter(present),
    documents: list(v.documents).map(document).filter(present),
    agreements: list(v.agreements).map(agreement).filter(present),
    programs: list(v.programs).map(program).filter(present),
    intakeForms: list(v.intakeForms).map(intakeForm).filter(present),
    chainTables: list(v.chainTables).map(chainTable).filter(present),
    assignableRoles: list(v.assignableRoles).map(assignableRole).filter(present),
    attachedRoles: list(v.attachedRoles).map(attachedRole).filter(present),
  };
  const hasCollections = Object.values(collections).some((items) => items.length > 0);
  if (!federation && !hasCollections) return null;
  return { ...collections, ...(federation ? { federation } : {}) };
}

const doneKey = (stepKey: string): string => `onboarding_${stepKey}_done`;

/**
 * Объявления приложения в реестрах ядра (03.12.2026, 487-46, решение
 * владельца: реестры — объявлением в манифесте).
 *
 * Расширение в монолите кладёт шаги подключения советом, документы, оферту и
 * программу в реестры ядра в `initialize()`. Приложение в своём контейнере
 * объявляет то же в манифесте; установка передаёт объявление ядру вместе с
 * заявкой на порты. Ядро хранит его в заявке и раскладывает по реестрам при
 * выдаче заявки и при каждом своём запуске: реестры живут в памяти ядра.
 * Снятие приложения убирает объявления.
 *
 * Оферта и программа предлагаются вступающим только после того, как совет
 * прошёл все шаги подключения, — как у расширения в монолите: иначе
 * пайщик подписал бы оферту программы, которую кооператив ещё не принял.
 */
@Injectable()
export class AppRegistriesService implements OnModuleInit {
  private readonly logger = new Logger(AppRegistriesService.name);
  /** Активная связка `federation.app → { packageId, federation }` для `IntercoopAppHooksDispatcher`. */
  private readonly federationApps = new Map<string, RegisteredFederationApp>();

  constructor(
    @Inject(APP_PORT_GRANT_STORE) private readonly grants: TableStore<AppPortGrantRecord>,
    @Inject(ONBOARDING_STEP_REGISTRY_PORT) private readonly steps: IOnboardingStepRegistryPort,
    @Inject(DOCUMENT_DECLARATION_PORT) private readonly documents: IDocumentDeclarationPort,
    @Inject(REGISTRATION_REGISTRY_PORT) private readonly registration: IRegistrationRegistryPort,
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
    @Optional() @Inject(CHAIN_CHANGES_PORT) private readonly chainChanges: IChainChangesPort | null = null,
    @Optional() @Inject(ROLE_ASSIGNMENTS_PORT) private readonly roleAssignments: IRoleAssignmentsPort | null = null,
    @Optional() private readonly appState: CatalogAppsStateService | null = null,
  ) {}

  /** Запуск ядра: объявления установленных наследников и связки федеративных приложений — снова в реестры. */
  async onModuleInit(): Promise<void> {
    await this.restoreHeirRegistries();
    await this.restoreFederationBindings();
  }

  private async isPackageEnabled(packageId: string): Promise<boolean> {
    return this.appState ? this.appState.isEnabled(packageId) : true;
  }

  private async restoreHeirRegistries(): Promise<void> {
    for (const [extension, data] of Object.entries(HEIR_EXTENSIONS)) {
      for (const packageId of data.heirs) {
        if (!(await this.isPackageEnabled(packageId))) continue;
        const grant = await this.grants.findOne({ packageId });
        const registries = parseAppRegistries(grant?.registries);
        if (!registries) continue;
        await this.apply(extension, registries).catch((e: unknown) =>
          this.logger.warn(`объявления ${packageId}: ${e instanceof Error ? e.message : String(e)}`),
        );
        if (registries.federation) this.restoreFederationBinding(packageId, registries.federation);
      }
    }
  }

  private async restoreFederationBindings(): Promise<void> {
    // Федеративные приложения не обязаны быть наследниками снятых расширений (например intercoop-probe).
    if (typeof this.grants.find !== 'function') return;
    const allGrants = await this.grants.find({});
    for (const grant of allGrants) {
      if (!(await this.isPackageEnabled(grant.packageId))) continue;
      const registries = parseAppRegistries(grant.registries);
      if (registries?.federation) this.restoreFederationBinding(grant.packageId, registries.federation);
    }
  }

  /**
   * Восстановление связки при старте не должно ронять контроллер из-за
   * конфликтующих строк в базе: коллизия логируется, первая связка остаётся.
   */
  private restoreFederationBinding(packageId: string, federation: AppFederationManifestDeclaration): void {
    try {
      this.registerFederationBinding(packageId, federation);
    } catch (e: unknown) {
      this.logger.warn(
        `связка федерации ${packageId} (${federation.app}) не восстановлена: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Получить `packageId` установленного федеративного приложения по его `app`-имени. */
  resolveFederationPackage(app: string): string | null {
    return this.federationApps.get(app)?.packageId ?? null;
  }

  /** Получить полную декларацию федеративного приложения по его `app`-имени. */
  getFederationApp(app: string): RegisteredFederationApp | null {
    return this.federationApps.get(app) ?? null;
  }

  /** Список всех активных федеративных приложений на узле. */
  listFederationApps(): RegisteredFederationApp[] {
    return [...this.federationApps.values()];
  }

  /**
   * Объявление при выдаче заявки: раскладывается по реестрам и только после
   * успешной раскладки записывается в заявку (находка Я2 аудита: реестр
   * отклонял чужой шаблон, а заявка уже хранила объявление).
   *
   * Пакет не наследник снятого расширения может объявить только `federation`
   * (`coopenomics.federation`); прочие реестры ядра принимаются только у наследников.
   */
  async declare(packageId: string, raw: unknown): Promise<void> {
    const extension = heirExtensionOf(packageId);
    const parsed = parseAppRegistries(raw);
    const federation = parsed?.federation ?? null;

    if (!extension) {
      if (federation) {
        this.registerFederationBinding(packageId, federation);
        await this.grants.update({ packageId }, { registries: { federation } });
        return;
      }
      this.unregisterFederationBindingsForPackage(packageId);
      await this.grants.update({ packageId }, { registries: null });
      if (raw) this.logger.warn(`пакет ${packageId} не наследник снятого расширения — объявления в реестрах ядра не принимаются`);
      return;
    }

    if (federation) this.registerFederationBinding(packageId, federation);
    else this.unregisterFederationBindingsForPackage(packageId);

    if (parsed) await this.apply(extension, parsed);
    else await this.withdrawExtension(extension, null);
    await this.grants.update({ packageId }, { registries: parsed });
  }

  /** Снятие или остановка приложения: его объявления и связка федерации убираются из реестров. */
  async withdraw(packageId: string): Promise<void> {
    this.unregisterFederationBindingsForPackage(packageId);
    const extension = heirExtensionOf(packageId);
    if (!extension) return;
    const grant = await this.grants.findOne({ packageId });
    await this.withdrawExtension(extension, parseAppRegistries(grant?.registries));
  }

  /** Повторное включение приложения: его объявления и связка федерации возвращаются без дублей. */
  async restore(packageId: string): Promise<void> {
    const grant = await this.grants.findOne({ packageId });
    const registries = parseAppRegistries(grant?.registries);
    if (registries?.federation) this.registerFederationBinding(packageId, registries.federation);
    const extension = heirExtensionOf(packageId);
    if (!extension) return;
    if (registries) await this.apply(extension, registries);
  }

  /**
   * Проверяет, свободно ли имя `coopenomics.federation.app` для указанного пакета,
   * до выдачи нового токена заявки, чтобы коллизия не оставляла лишний грант в БД.
   */
  assertFederationAvailable(packageId: string, raw: unknown): void {
    const federation = parseAppRegistries(raw)?.federation;
    if (federation) this.assertNoFederationCollision(packageId, federation);
  }

  private assertNoFederationCollision(packageId: string, federation: AppFederationManifestDeclaration): void {
    const existing = this.federationApps.get(federation.app);
    if (existing && existing.packageId !== packageId) {
      throw DomainError.conflict('APPS_CATALOG_PROXY_FEDERATION_APP_COLLISION', {
        app: federation.app,
        existing_package_id: existing.packageId,
        package_id: packageId,
      });
    }
  }

  private registerFederationBinding(packageId: string, federation: AppFederationManifestDeclaration): void {
    this.assertNoFederationCollision(packageId, federation);
    this.unregisterFederationBindingsForPackage(packageId);
    this.federationApps.set(federation.app, { packageId, federation });
  }

  private unregisterFederationBindingsForPackage(packageId: string): void {
    for (const [app, entry] of this.federationApps) {
      if (entry.packageId === packageId) this.federationApps.delete(app);
    }
  }

  /** Совет прошёл все шаги подключения: оферта и программа — во вступление. */
  @OnEvent(ONBOARDING_COMPLETED_EVENT)
  async onOnboardingCompleted(payload: InnerOnboardingCompletedPayload): Promise<void> {
    if (!Object.prototype.hasOwnProperty.call(HEIR_EXTENSIONS, payload.extension_name)) return;
    const data = HEIR_EXTENSIONS[payload.extension_name];
    for (const packageId of data.heirs) {
      const grant = await this.grants.findOne({ packageId });
      const registries = parseAppRegistries(grant?.registries);
      if (registries) await this.offer(payload.extension_name, registries);
    }
  }

  private async apply(extension: string, registries: AppRegistries): Promise<void> {
    this.steps.unregisterStepsByExtension(extension);
    for (const step of registries.onboardingSteps) this.steps.registerStep({ ...step, extension_name: extension });
    await this.documents.unregisterByExtension(extension);
    if (registries.documents.length > 0) {
      await this.documents.registerDocuments(registries.documents.map((d) => ({ ...d, extension_name: extension })));
    }
    // Объявление таблицы в ленте не снимается: сигнал без подписчика ничего не меняет.
    if (registries.chainTables.length > 0) this.chainChanges?.declareTables(registries.chainTables);
    this.roleAssignments?.undeclare?.(extension);
    if (registries.assignableRoles.length > 0) this.roleAssignments?.declare(extension, registries.assignableRoles);
    this.roleAssignments?.attach(extension, registries.attachedRoles);
    await this.offer(extension, registries);
  }

  /** Оферта, анкеты и программы во вступлении — только после всех шагов подключения советом. */
  private async offer(extension: string, registries: AppRegistries): Promise<void> {
    this.unregisterOffer(extension, registries);
    if (!(await this.onboardingDone(extension, registries))) return;
    for (const { doc_data_hash_config_key: hashKey, ...a } of registries.agreements) {
      this.registration.registerAgreement({
        ...a,
        extension_name: extension,
        ...(hashKey ? { resolve_doc_data_hash: () => this.resolveConfigHash(extension, hashKey) } : {}),
      });
    }
    for (const f of registries.intakeForms) this.registration.registerIntakeForm({ ...f, extension_name: extension });
    for (const p of registries.programs) this.registration.registerProgram({ ...p, extension_name: extension });
  }

  private async resolveConfigHash(extension: string, configKey: string): Promise<string | undefined> {
    const row = await this.extensions.findByName(extension);
    const val = (row?.config as Record<string, unknown> | undefined)?.[configKey];
    return typeof val === 'string' && val.length > 0 ? val : undefined;
  }

  private unregisterOffer(extension: string, registries: AppRegistries | null): void {
    for (const a of registries?.agreements ?? []) this.registration.unregisterAgreement(a.id, extension);
    for (const f of registries?.intakeForms ?? []) this.registration.unregisterIntakeForm(f.id, extension);
    for (const p of registries?.programs ?? []) this.registration.unregisterProgram(p.key, extension);
  }

  private async withdrawExtension(extension: string, registries: AppRegistries | null): Promise<void> {
    this.steps.unregisterStepsByExtension(extension);
    await this.documents.unregisterByExtension(extension);
    this.roleAssignments?.undeclare?.(extension);
    this.roleAssignments?.attach(extension, []);
    this.unregisterOffer(extension, registries);
  }

  private async onboardingDone(extension: string, registries: AppRegistries): Promise<boolean> {
    if (registries.onboardingSteps.length === 0) return true;
    const row = await this.extensions.findByName(extension);
    const config = (row?.config ?? {}) as Record<string, unknown>;
    return registries.onboardingSteps.every((s) => Boolean(config[doneKey(s.step_key)]));
  }
}
