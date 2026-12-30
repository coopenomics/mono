/**
 * Объявления приложения в реестрах ядра (03.12.2026, 487-46).
 *
 * «Стол заказов» в своём контейнере объявляет в манифесте шаги подключения
 * советом, документы, оферту и программу во вступлении. Ядро принимает
 * объявление только от наследника снятого расширения, ведёт его под именем
 * расширения (`market`) и предлагает оферту вступающим только после всех шагов
 * совета — как расширение в монолите.
 */
import {
  AppRegistriesService,
  heirExtensionOf,
  parseAppRegistries,
} from '~/extensions/apps-catalog-proxy/application/services/app-registries.service';

const MKT = '@voskhod/marketplace';

const STEPS = [
  { step_key: 'marketplace_provision', event_type: 'SOVIET_DECISION', vars_field: 'marketplace_provision', generator: 'free_decision', default_title: 'Положение', order: 10 },
  { step_key: 'marketplace_offer_template', event_type: 'SOVIET_DECISION', vars_field: 'marketplace_offer_template', generator: 'free_decision', order: 20 },
];
const MANIFEST = {
  onboardingSteps: STEPS,
  documents: [
    { registry_id: 1110, kind: 'provision', approval: 'required', bundle: 'marketplace_provision', vars_field: 'marketplace_provision', order: 10 },
    { registry_id: 1190, kind: 'service', approval: 'none', order: 90 },
  ],
  agreements: [
    { id: 'marketplace_offer', registry_id: 1111, agreement_type: 'marketplace', title: 'Оферта', checkbox_text: 'Принимаю', link_text: 'оферту', applicable_account_types: [], order: 7 },
  ],
  programs: [
    { key: 'MARKETPLACE', title: 'Стол заказов', description: 'Программа', applicable_account_types: ['individual', 'organization'], agreement_ids: ['marketplace_offer'], order: 3 },
  ],
};

function harness(config: Record<string, unknown> = {}) {
  const rows = new Map<string, Record<string, unknown>>([[MKT, { packageId: MKT, registries: null }]]);
  const grants = {
    findOne: jest.fn(async ({ packageId }: { packageId: string }) => rows.get(packageId) ?? null),
    update: jest.fn(async ({ packageId }: { packageId: string }, patch: Record<string, unknown>) => {
      const row = rows.get(packageId);
      if (row) Object.assign(row, patch);
      return row ? 1 : 0;
    }),
  };
  const steps = { registerStep: jest.fn(), unregisterStepsByExtension: jest.fn() };
  const documents = { registerDocuments: jest.fn(async () => undefined), unregisterByExtension: jest.fn(async () => undefined) };
  const registration = {
    registerAgreement: jest.fn(),
    unregisterAgreement: jest.fn(),
    registerProgram: jest.fn(),
    unregisterProgram: jest.fn(),
  };
  const extensions = { findByName: jest.fn(async (name: string) => (name === 'market' ? { name, config } : null)) };
  const service = new AppRegistriesService(grants as any, steps as any, documents as any, registration as any, extensions as any);
  return { service, rows, grants, steps, documents, registration, extensions };
}

const harnessParts = () => harness();

const allDone = { onboarding_marketplace_provision_done: true, onboarding_marketplace_offer_template_done: true };

describe('объявления приложения в реестрах ядра', () => {
  it('happy: наследник «Стола заказов» объявил шаги и документы — ядро ведёт их под именем расширения market и хранит в заявке', async () => {
    const { service, rows, steps, documents, registration } = harness();
    await service.declare(MKT, MANIFEST);
    expect(heirExtensionOf(MKT)).toBe('market');
    expect(steps.unregisterStepsByExtension).toHaveBeenCalledWith('market');
    expect(steps.registerStep.mock.calls.map(([s]) => [s.extension_name, s.step_key])).toEqual([
      ['market', 'marketplace_provision'],
      ['market', 'marketplace_offer_template'],
    ]);
    expect(documents.unregisterByExtension).toHaveBeenCalledWith('market');
    expect((documents.registerDocuments.mock.calls[0] as any)[0].map((d: any) => [d.extension_name, d.registry_id])).toEqual([
      ['market', 1110],
      ['market', 1190],
    ]);
    expect(rows.get(MKT)!.registries).toEqual(parseAppRegistries(MANIFEST));
    // Совет шаги не прошёл — оферты во вступлении нет.
    expect(registration.registerAgreement).not.toHaveBeenCalled();
    expect(registration.registerProgram).not.toHaveBeenCalled();
  });

  it('happy: совет прошёл все шаги подключения — оферта и программа предлагаются вступающим', async () => {
    const { service, registration } = harness(allDone);
    await service.declare(MKT, MANIFEST);
    expect(registration.registerAgreement).toHaveBeenCalledWith(expect.objectContaining({ id: 'marketplace_offer', registry_id: 1111, extension_name: 'market' }));
    expect(registration.registerProgram).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'MARKETPLACE', agreement_ids: ['marketplace_offer'], applicable_account_types: ['individual', 'organization'], extension_name: 'market' }),
    );
  });

  it('side: совет выполнил один шаг из двух — оферта не предлагается', async () => {
    const { service, registration } = harness({ onboarding_marketplace_provision_done: true });
    await service.declare(MKT, MANIFEST);
    expect(registration.registerAgreement).not.toHaveBeenCalled();
  });

  it('side: событие завершения онбординга market — оферта и программа из хранимого объявления', async () => {
    const config: Record<string, unknown> = {};
    const { service, registration } = harness(config);
    await service.declare(MKT, MANIFEST);
    Object.assign(config, allDone);
    await service.onOnboardingCompleted({ extension_name: 'market' });
    expect(registration.registerAgreement).toHaveBeenCalledTimes(1);
    expect(registration.registerProgram).toHaveBeenCalledTimes(1);
  });

  it('side: событие завершения онбординга чужого расширения — реестры не трогаются', async () => {
    const { service, registration } = harness(allDone);
    await service.onOnboardingCompleted({ extension_name: 'capital' });
    await service.onOnboardingCompleted({ extension_name: 'toString' });
    expect(registration.registerAgreement).not.toHaveBeenCalled();
  });

  it('side: запуск ядра — объявление установленного наследника снова раскладывается по реестрам', async () => {
    const { service, rows, steps, registration } = harness(allDone);
    rows.get(MKT)!.registries = MANIFEST;
    await service.onModuleInit();
    expect(steps.registerStep).toHaveBeenCalledTimes(2);
    expect(registration.registerAgreement).toHaveBeenCalledTimes(1);
  });

  it('side: снятие приложения убирает шаги, документы, оферту и программу market', async () => {
    const { service, steps, documents, registration } = harness(allDone);
    await service.declare(MKT, MANIFEST);
    jest.clearAllMocks();
    await service.withdraw(MKT);
    expect(steps.unregisterStepsByExtension).toHaveBeenCalledWith('market');
    expect(documents.unregisterByExtension).toHaveBeenCalledWith('market');
    expect(registration.unregisterAgreement).toHaveBeenCalledWith('marketplace_offer', 'market');
    expect(registration.unregisterProgram).toHaveBeenCalledWith('MARKETPLACE', 'market');
  });

  it('break: [apps.registries.declare.break.02] реестр отклонил объявление — заявка его не хранит (находка Я2)', async () => {
    const { service, rows, documents } = harness();
    documents.registerDocuments.mockRejectedValueOnce(new Error('Шаблон 1110 уже объявлен расширением core'));
    await expect(service.declare(MKT, MANIFEST)).rejects.toThrow('уже объявлен');
    expect(rows.get(MKT)!.registries).toBeNull();
  });

  it('break: пакет не наследник снятого расширения — объявление не принимается и не хранится', async () => {
    const { service, rows, steps, documents, registration } = harness(allDone);
    rows.set('@voskhod/exampleapp', { packageId: '@voskhod/exampleapp', registries: null });
    await service.declare('@voskhod/exampleapp', MANIFEST);
    expect(rows.get('@voskhod/exampleapp')!.registries).toBeNull();
    expect(steps.registerStep).not.toHaveBeenCalled();
    expect(documents.registerDocuments).not.toHaveBeenCalled();
    expect(registration.registerAgreement).not.toHaveBeenCalled();
  });

  it('break: записи неверного вида отбрасываются — генератор вне перечня, ключ с подстановкой, тип счёта вне перечня', () => {
    const parsed = parseAppRegistries({
      onboardingSteps: [STEPS[0], { ...STEPS[1], generator: 'shell' }, { ...STEPS[1], step_key: "x'; drop table" }],
      documents: [{ registry_id: -1, kind: 'form', approval: 'none', order: 1 }, { registry_id: 5, kind: 'secret', approval: 'none', order: 1 }],
      agreements: [{ ...MANIFEST.agreements[0], checkbox_text: '' }],
      programs: [{ ...MANIFEST.programs[0], applicable_account_types: ['individual', 'robot'], agreement_ids: ['marketplace_offer', 'a b'] }],
    })!;
    expect(parsed.onboardingSteps.map((s) => s.step_key)).toEqual(['marketplace_provision']);
    expect(parsed.documents).toEqual([]);
    expect(parsed.agreements).toEqual([]);
    expect(parsed.programs[0].applicable_account_types).toEqual(['individual']);
    expect(parsed.programs[0].agreement_ids).toEqual(['marketplace_offer']);
  });

  it('side: пустое объявление либо не объект — null, реестры market очищаются', async () => {
    expect(parseAppRegistries(undefined)).toBeNull();
    expect(parseAppRegistries([MANIFEST])).toBeNull();
    expect(parseAppRegistries({ onboardingSteps: [] })).toBeNull();
    const { service, steps, documents } = harness();
    await service.declare(MKT, undefined);
    expect(steps.unregisterStepsByExtension).toHaveBeenCalledWith('market');
    expect(documents.unregisterByExtension).toHaveBeenCalledWith('market');
    expect(steps.registerStep).not.toHaveBeenCalled();
  });

  it('side: признака «расширение ещё в монолите» нет (задача 12) — объявление наследника раскладывается при выдаче, при запуске ядра и снимается при снятии', async () => {
    const { service, rows, steps, documents } = harness(allDone);
    await service.declare(MKT, MANIFEST);
    await service.onModuleInit();
    expect(rows.get(MKT)!.registries).not.toBeNull();
    expect(steps.registerStep).toHaveBeenCalled();
    await service.withdraw(MKT);
    expect(steps.unregisterStepsByExtension).toHaveBeenCalledWith('market');
    expect(documents.unregisterByExtension).toHaveBeenCalledWith('market');
  });
  it('happy: вклад приложения в общие роли разбирается, применяется и снимается вместе с приложением', async () => {
    const { grants, steps, documents, registration, extensions } = harness();
    const roleAssignments = { declare: jest.fn(), undeclare: jest.fn(), attach: jest.fn() };
    const service = new AppRegistriesService(
      grants as any,
      steps as any,
      documents as any,
      registration as any,
      extensions as any,
      null as any,
      roleAssignments as any
    );
    await service.declare(MKT, {
      ...MANIFEST,
      assignableRoles: [
        { key: 'storekeeper', title: 'Кладовщик', description: 'Ведёт склад', permissions: [{ title: 'Склад', access: 'write', rights: ['Stock:manage'] }] },
      ],
      attachedRoles: [
        { key: 'cashier', permissions: [{ title: 'Синхронизация Сбера', access: 'write', rights: ['Sberpoll:sync'] }] },
      ],
    });
    expect(roleAssignments.declare).toHaveBeenCalledWith('market', [expect.objectContaining({ key: 'storekeeper' })]);
    expect(roleAssignments.attach).toHaveBeenCalledWith('market', [
      { key: 'cashier', permissions: [{ title: 'Синхронизация Сбера', access: 'write', rights: ['Sberpoll:sync'] }] },
    ]);
    await service.withdraw(MKT);
    expect(roleAssignments.undeclare).toHaveBeenCalledWith('market');
    expect(roleAssignments.attach).toHaveBeenLastCalledWith('market', []);
  });

  it('side: запуск ядра не восстанавливает объявления выключенного приложения', async () => {
    const { rows, steps, grants, documents, registration, extensions } = harness(allDone);
    rows.get(MKT)!.registries = MANIFEST;
    const appState = { isEnabled: jest.fn(async () => false) };
    const service = new AppRegistriesService(
      grants as any,
      steps as any,
      documents as any,
      registration as any,
      extensions as any,
      null as any,
      null as any,
      appState as any
    );
    await service.onModuleInit();
    expect(appState.isEnabled).toHaveBeenCalledWith(MKT);
    expect(steps.registerStep).not.toHaveBeenCalled();
  });

  it('happy: таблицы цепи «Стола заказов» объявляются в ленте ядра; имена вне правил цепи отбрасываются', async () => {
    const { grants, steps, documents, registration } = harnessParts();
    const chainChanges = { declareTables: jest.fn() };
    const extensions = { findByName: jest.fn(async () => ({ name: 'market', config: {} })) };
    const service = new AppRegistriesService(grants as any, steps as any, documents as any, registration as any, extensions as any, chainChanges as any);
    await service.declare(MKT, {
      ...MANIFEST,
      chainTables: [
        { code: 'marketplace', table: 'invbranches' },
        { code: 'marketplace', table: 'investors', owner_field: 'username' },
        { code: 'Market Place', table: 'x' },
        { code: 'marketplace', table: 'drop;table' },
      ],
    });
    expect(chainChanges.declareTables).toHaveBeenCalledWith([
      { code: 'marketplace', table: 'invbranches' },
      { code: 'marketplace', table: 'investors', owner_field: 'username' },
    ]);
  });
});
