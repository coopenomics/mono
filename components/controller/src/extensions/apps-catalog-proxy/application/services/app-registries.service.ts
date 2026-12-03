import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { EXTENSION_REPOSITORY, TableStore, type ExtensionDomainRepository } from '@coopenomics/extension-kit';
import {
  DOCUMENT_DECLARATION_PORT,
  InnerAccountType,
  ONBOARDING_COMPLETED_EVENT,
  ONBOARDING_STEP_REGISTRY_PORT,
  REGISTRATION_REGISTRY_PORT,
  type IDocumentDeclarationPort,
  type InnerAgreementRegistration,
  type InnerDocumentDeclaration,
  type InnerOnboardingCompletedPayload,
  type InnerOnboardingStep,
  type InnerProgramRegistration,
  type IOnboardingStepRegistryPort,
  type IRegistrationRegistryPort,
} from '@coopenomics/innercoop';
import { APP_PORT_GRANT_STORE } from '../../infrastructure/database/apps-catalog-proxy-stores';
import { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import { LEGACY_EXTENSION_DATA } from './legacy-data.catalog';

type Declared<T> = Omit<T, 'extension_name'>;

/**
 * Что приложение объявляет в реестрах ядра (`coopenomics.coreRegistries`
 * манифеста): шаги подключения советом, документы кооператива, оферту и
 * программу во вступлении. Имя расширения ядро ставит само.
 */
export interface AppRegistries {
  onboardingSteps: Declared<InnerOnboardingStep>[];
  documents: Declared<InnerDocumentDeclaration>[];
  agreements: Declared<Omit<InnerAgreementRegistration, 'resolve_doc_data_hash'>>[];
  programs: Declared<InnerProgramRegistration>[];
}

const ACCOUNT_TYPES: ReadonlySet<string> = new Set(Object.values(InnerAccountType));
const KEY = /^[a-z][a-z0-9_]{0,63}$/i;

const str = (v: unknown, max = 512): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const optStr = (v: unknown, max = 512): string | undefined => (str(v, max) ? v : undefined);
const accountTypes = (v: unknown): InnerAccountType[] => list(v).filter((t): t is InnerAccountType => typeof t === 'string' && ACCOUNT_TYPES.has(t));
const keys = (v: unknown): string[] => list(v).filter((k): k is string => typeof k === 'string' && KEY.test(k));

function onboardingStep(item: unknown): Declared<InnerOnboardingStep> | null {
  const v = (item ?? {}) as Record<string, unknown>;
  if (!(str(v.step_key, 64) && KEY.test(v.step_key) && str(v.vars_field, 64) && KEY.test(v.vars_field) && int(v.order))) return null;
  if (v.event_type !== 'SOVIET_DECISION' && v.event_type !== 'MEET_DECISION') return null;
  if (v.generator !== 'free_decision' && v.generator !== 'meet') return null;
  return { step_key: v.step_key, event_type: v.event_type, vars_field: v.vars_field, generator: v.generator, default_title: optStr(v.default_title), order: v.order };
}

function document(item: unknown): Declared<InnerDocumentDeclaration> | null {
  const v = (item ?? {}) as Record<string, unknown>;
  if (!(int(v.registry_id) && v.registry_id > 0 && int(v.order))) return null;
  if (v.kind !== 'agreement' && v.kind !== 'provision' && v.kind !== 'form' && v.kind !== 'service') return null;
  if (v.approval !== 'required' && v.approval !== 'none') return null;
  return {
    registry_id: v.registry_id,
    kind: v.kind,
    approval: v.approval,
    bundle: optStr(v.bundle, 64),
    vars_field: optStr(v.vars_field, 64),
    title: optStr(v.title),
    order: v.order,
  };
}

function agreement(item: unknown): AppRegistries['agreements'][number] | null {
  const v = (item ?? {}) as Record<string, unknown>;
  if (!(str(v.id, 64) && KEY.test(v.id) && int(v.registry_id) && v.registry_id > 0 && str(v.agreement_type, 64) && int(v.order))) return null;
  if (!(str(v.title) && str(v.checkbox_text) && str(v.link_text))) return null;
  return {
    id: v.id,
    registry_id: v.registry_id,
    agreement_type: v.agreement_type,
    title: v.title,
    checkbox_text: v.checkbox_text,
    link_text: v.link_text,
    applicable_account_types: accountTypes(v.applicable_account_types),
    order: v.order,
  };
}

function program(item: unknown): Declared<InnerProgramRegistration> | null {
  const v = (item ?? {}) as Record<string, unknown>;
  if (!(str(v.key, 64) && KEY.test(v.key) && str(v.title) && str(v.description, 4096) && int(v.order))) return null;
  return {
    key: v.key,
    title: v.title,
    description: v.description,
    image_url: optStr(v.image_url, 1024),
    requirements: optStr(v.requirements, 4096),
    applicable_account_types: accountTypes(v.applicable_account_types),
    agreement_ids: keys(v.agreement_ids),
    intake_form_ids: v.intake_form_ids === undefined ? undefined : keys(v.intake_form_ids),
    order: v.order,
  };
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
  const parsed: AppRegistries = {
    onboardingSteps: list(v.onboardingSteps).map(onboardingStep).filter(present),
    documents: list(v.documents).map(document).filter(present),
    agreements: list(v.agreements).map(agreement).filter(present),
    programs: list(v.programs).map(program).filter(present),
  };
  const empty = Object.values(parsed).every((items) => items.length === 0);
  return empty ? null : parsed;
}

/**
 * Имя снятого расширения, наследником которого назван пакет. Объявлять в
 * реестрах ядра вправе только наследник: шаги совета и отметки их выполнения
 * живут в строке расширения в реестре расширений узла, оферта во вступлении
 * касается каждого вступающего пайщика.
 */
export function heirExtensionOf(packageId: string): string | null {
  for (const [extension, data] of Object.entries(LEGACY_EXTENSION_DATA)) {
    if (data.heirs.includes(packageId)) return extension;
  }
  return null;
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

  constructor(
    @Inject(APP_PORT_GRANT_STORE) private readonly grants: TableStore<AppPortGrantRecord>,
    @Inject(ONBOARDING_STEP_REGISTRY_PORT) private readonly steps: IOnboardingStepRegistryPort,
    @Inject(DOCUMENT_DECLARATION_PORT) private readonly documents: IDocumentDeclarationPort,
    @Inject(REGISTRATION_REGISTRY_PORT) private readonly registration: IRegistrationRegistryPort,
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
  ) {}

  /** Запуск ядра: объявления установленных наследников — снова в реестры. */
  async onModuleInit(): Promise<void> {
    for (const [extension, data] of Object.entries(LEGACY_EXTENSION_DATA)) {
      // Расширение ещё в монолите: реестры заполняет оно само.
      if (data.embedded) continue;
      for (const packageId of data.heirs) {
        const grant = await this.grants.findOne({ packageId });
        const registries = parseAppRegistries(grant?.registries);
        if (!registries) continue;
        await this.apply(extension, registries).catch((e: unknown) =>
          this.logger.warn(`объявления ${packageId}: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
    }
  }

  /**
   * Объявление при выдаче заявки: хранится в заявке и раскладывается по
   * реестрам. Пакет не наследник — объявление не принимается.
   */
  async declare(packageId: string, raw: unknown): Promise<void> {
    const extension = heirExtensionOf(packageId);
    const registries = extension ? parseAppRegistries(raw) : null;
    await this.grants.update({ packageId }, { registries });
    if (!extension) {
      if (raw) this.logger.warn(`пакет ${packageId} не наследник снятого расширения — объявления в реестрах ядра не принимаются`);
      return;
    }
    if (LEGACY_EXTENSION_DATA[extension].embedded) return;
    if (registries) await this.apply(extension, registries);
    else await this.withdrawExtension(extension, null);
  }

  /** Снятие приложения: его объявления убираются из реестров. Вызывается до стирания заявки. */
  async withdraw(packageId: string): Promise<void> {
    const extension = heirExtensionOf(packageId);
    if (!extension || LEGACY_EXTENSION_DATA[extension].embedded) return;
    const grant = await this.grants.findOne({ packageId });
    await this.withdrawExtension(extension, parseAppRegistries(grant?.registries));
  }

  /** Совет прошёл все шаги подключения: оферта и программа — во вступление. */
  @OnEvent(ONBOARDING_COMPLETED_EVENT)
  async onOnboardingCompleted(payload: InnerOnboardingCompletedPayload): Promise<void> {
    const data = LEGACY_EXTENSION_DATA[payload.extension_name];
    if (!Object.prototype.hasOwnProperty.call(LEGACY_EXTENSION_DATA, payload.extension_name) || data.embedded) return;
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
    await this.offer(extension, registries);
  }

  /** Оферта и программа во вступлении — только после всех шагов подключения советом. */
  private async offer(extension: string, registries: AppRegistries): Promise<void> {
    this.unregisterOffer(extension, registries);
    if (!(await this.onboardingDone(extension, registries))) return;
    for (const a of registries.agreements) this.registration.registerAgreement({ ...a, extension_name: extension });
    for (const p of registries.programs) this.registration.registerProgram({ ...p, extension_name: extension });
  }

  private unregisterOffer(extension: string, registries: AppRegistries | null): void {
    for (const a of registries?.agreements ?? []) this.registration.unregisterAgreement(a.id, extension);
    for (const p of registries?.programs ?? []) this.registration.unregisterProgram(p.key, extension);
  }

  private async withdrawExtension(extension: string, registries: AppRegistries | null): Promise<void> {
    this.steps.unregisterStepsByExtension(extension);
    await this.documents.unregisterByExtension(extension);
    this.unregisterOffer(extension, registries);
  }

  private async onboardingDone(extension: string, registries: AppRegistries): Promise<boolean> {
    if (registries.onboardingSteps.length === 0) return true;
    const row = await this.extensions.findByName(extension);
    const config = (row?.config ?? {}) as Record<string, unknown>;
    return registries.onboardingSteps.every((s) => Boolean(config[doneKey(s.step_key)]));
  }
}
