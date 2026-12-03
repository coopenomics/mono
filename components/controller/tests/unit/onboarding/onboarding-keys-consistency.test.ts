/**
 * Согласованность ключей подключения расширений (C28-42, случай 17.09.2026).
 *
 * Утверждение документа идёт двумя входами — из карточки подключения программы
 * и со вкладки «Шаблоны документов». Оба кладут в событие о решении совета один
 * и тот же ключ шага: имя пакета документов (`bundle`). Закрыть шаг подключения
 * может только приёмник, который этот ключ узнаёт.
 *
 * Ключи разъехались один раз: Положение «Генератора» объявлено пакетом
 * `generator_program`, а приёмник capital знал только прежнее имя шага
 * `generator_program_template`. Решение совета не засчитывалось, подключение
 * оставалось незавершённым, и программы capital не попадали во вступление —
 * при том что карточка подключения показывала шаг закрытым (она сверяется с
 * утверждением в цепи).
 *
 * Тест берёт пакеты из самих объявлений документов, поэтому новый документ с
 * утверждением советом не пройдёт мимо: либо приёмник его узнаёт, либо пакет
 * осознанно вписан в исключения ниже.
 */
import type { InnerDocumentDeclaration } from '@coopenomics/innercoop';
import { registerCapitalDocuments } from '~/extensions/capital/application/onboarding/register-capital-documents';
import { CORE_DOCUMENT_DECLARATIONS } from '~/domain/document-approval/constants/core-document-declarations';
import { CapitalOnboardingEventsService } from '~/extensions/capital/application/services/onboarding-events.service';
import { ChairmanOnboardingEventsService } from '~/extensions/chairman/application/services/onboarding-events.service';
import { ExtensionOnboardingEventsService } from '~/domain/onboarding/services/extension-onboarding-events.service';
import { OnboardingStepsRegistryService } from '~/domain/onboarding/services/onboarding-steps-registry.service';
import { parseAppRegistries } from '~/extensions/apps-catalog-proxy/application/services/app-registries.service';

function makeLoggerStub() {
  return { setContext: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), log: jest.fn() } as any;
}

function makeRepoStub(name: string) {
  const extension = { name, config: {} as Record<string, unknown> } as any;
  return {
    findByName: jest.fn(async () => extension),
    patchConfig: jest.fn(async (_name: string, patch: Record<string, unknown>) => {
      Object.assign(extension.config, patch);
      return extension;
    }),
  };
}

async function declarationsOf(
  register: (port: any) => Promise<void>
): Promise<InnerDocumentDeclaration[]> {
  const declared: InnerDocumentDeclaration[] = [];
  await register({
    unregisterByExtension: jest.fn(async () => undefined),
    registerDocuments: jest.fn(async (docs: InnerDocumentDeclaration[]) => {
      declared.push(...docs);
    }),
  });
  return declared;
}

/** Пакеты, утверждение которых закрывает шаг подключения: у них есть поле реквизитов протокола. */
const stepBundles = (declarations: InnerDocumentDeclaration[]): string[] => [
  ...new Set(
    declarations
      .filter((d) => d.approval === 'required' && d.bundle && d.vars_field)
      .map((d) => d.bundle as string)
  ),
];

const trackedEvent = (extension: string, step: string) =>
  ({ result: { metadata: { onboarding_step: step, extension }, decision_id: '1', vars_field: step } } as any);

describe('ключи подключения: пакет документов узнаётся приёмником решения', () => {
  it('capital: каждое утверждение закрывает свой шаг', async () => {
    const bundles = stepBundles(await declarationsOf(registerCapitalDocuments));
    expect(bundles.length).toBe(5);

    for (const bundle of bundles) {
      const repo = makeRepoStub('capital');
      const service = new CapitalOnboardingEventsService(
        repo as any,
        undefined as any,
        undefined as any,
        makeLoggerStub(),
        { emit: jest.fn() } as any
      );

      await service.handleDecisionTracked(trackedEvent('capital', bundle));

      expect({ bundle, flags: repo.patchConfig.mock.calls.length }).toEqual({ bundle, flags: 1 });
    }
  });

  it('chairman: каждое утверждение документа ядра закрывает свой шаг', async () => {
    // Оферту о присоединении к платформе (50) утверждает только совет оператора,
    // шага подключения кооператива за ней нет.
    const NOT_A_STEP = ['coopenomics_agreement'];
    const bundles = stepBundles(CORE_DOCUMENT_DECLARATIONS).filter((b) => !NOT_A_STEP.includes(b));
    expect(bundles.length).toBeGreaterThanOrEqual(5);

    for (const bundle of bundles) {
      const repo = makeRepoStub('chairman');
      const service = new ChairmanOnboardingEventsService(repo as any, makeLoggerStub(), { emit: jest.fn() } as any);

      await service.handleDecisionTracked(trackedEvent('chairman', bundle));

      expect({ bundle, flags: repo.patchConfig.mock.calls.length }).toEqual({ bundle, flags: 1 });
    }
  });

  it('приложение каталога: шаг из манифеста закрывается общим приёмником под именем снятого расширения', async () => {
    // «Стол заказов» снят из ядра (487-46): шаги и документы объявляет манифест
    // пакета @voskhod/marketplace, ядро раскладывает их под именем market
    // (AppRegistriesService). Совпадение пакета документов и ключа шага внутри
    // манифеста держит тест marketplace-onboarding-keys.test.ts репозитория
    // C9S/app-marketplace; здесь — что общий приёмник узнаёт такой шаг.
    const registries = parseAppRegistries({
      onboardingSteps: [
        { step_key: 'marketplace_provision', event_type: 'SOVIET_DECISION', vars_field: 'marketplace_provision', generator: 'free_decision', order: 10 },
        { step_key: 'marketplace_offer_template', event_type: 'SOVIET_DECISION', vars_field: 'marketplace_offer_template', generator: 'free_decision', order: 20 },
      ],
      documents: [
        { registry_id: 1110, kind: 'provision', approval: 'required', bundle: 'marketplace_provision', vars_field: 'marketplace_provision', order: 10 },
        { registry_id: 1111, kind: 'agreement', approval: 'required', bundle: 'marketplace_offer_template', vars_field: 'marketplace_offer_template', order: 20 },
      ],
    });
    expect(registries).not.toBeNull();

    const steps = new OnboardingStepsRegistryService();
    for (const step of registries!.onboardingSteps) steps.registerStep({ ...step, extension_name: 'market' } as any);
    const bundles = stepBundles(registries!.documents as unknown as InnerDocumentDeclaration[]);
    expect(bundles).toEqual(['marketplace_provision', 'marketplace_offer_template']);

    for (const bundle of bundles) {
      expect(steps.getStep('market', bundle)).toBeTruthy();

      const repo = makeRepoStub('market');
      const service = new ExtensionOnboardingEventsService(
        repo as any,
        steps as any,
        makeLoggerStub(),
        { emit: jest.fn() } as any
      );

      await service.handleDecisionTracked(trackedEvent('market', bundle));

      expect(repo.patchConfig).toHaveBeenCalledWith('market', { [`onboarding_${bundle}_done`]: true });
    }
  });
});
