import { MonoAccountStatus } from '@coopenomics/innercoop';
import {
  FederationRights,
  federationAttachedRoles,
  federationRightsTable,
} from '~/extensions/federation/application/access/federation-rights';
import { FederationExtension } from '~/extensions/federation/federation.extension';
import {
  FEDERATION_DOCUMENT_DECLARATIONS,
  FEDERATION_EXTENSION_NAME,
} from '~/extensions/federation/federation.declarations';

describe('FederationRights и FederationExtension (FR1)', () => {
  function createRightsHarness(enabled: boolean, assignedRoles: string[] = []) {
    const grantsRegistry = { register: jest.fn() };
    const roleAssignments = {
      attach: jest.fn(),
      rolesOf: jest.fn().mockResolvedValue(assignedRoles),
    };
    const extensionRepository = {
      findByName: jest.fn().mockResolvedValue(enabled ? { name: FEDERATION_EXTENSION_NAME, enabled: true } : null),
    };

    const rights = new FederationRights(
      grantsRegistry as never,
      roleAssignments as never,
      extensionRepository as never,
    );

    return { rights, grantsRegistry, roleAssignments, extensionRepository };
  }

  it('регистрирует привязанную роль бухгалтера и десктоп-гранты при старте модуля', () => {
    const { rights, grantsRegistry, roleAssignments } = createRightsHarness(true);

    rights.onModuleInit();

    expect(roleAssignments.attach).toHaveBeenCalledWith(FEDERATION_EXTENSION_NAME, federationAttachedRoles);
    expect(grantsRegistry.register).toHaveBeenCalledTimes(1);
    expect(federationRightsTable.chairman[0].rights.Federation).toEqual(
      expect.arrayContaining(['read:summary', 'read', 'manage', 'clearing:read', 'clearing:manage']),
    );
    expect(federationRightsTable.accountant[0].rights.Federation).toEqual(
      expect.arrayContaining(['read:summary', 'read', 'clearing:read', 'clearing:manage']),
    );
    expect(federationRightsTable.participant[0].rights.Federation).toEqual(['read:summary']);
  });

  it('возвращает пустой набор ролей, пока расширение federation не установлено председателем', async () => {
    const { rights } = createRightsHarness(false, ['accountant']);

    const roles = await rights.roles({
      username: 'chairman1',
      status: MonoAccountStatus.Active,
      role: 'chairman',
    } as never);

    expect(roles).toEqual([]);
  });

  it('выдаёт председателю и назначенному бухгалтеру соответствующие роли при включённом приложении', async () => {
    const { rights } = createRightsHarness(true, ['accountant']);

    const roles = await rights.roles({
      username: 'accuser',
      status: MonoAccountStatus.Active,
      role: 'user',
    } as never);

    expect(roles).toContain('participant');
    expect(roles).toContain('accountant');
  });

  it('инициализирует FederationExtension и регистрирует шаблоны Федерации 4000–4006 через DOCUMENT_DECLARATION_PORT', async () => {
    const extensionRepository = {
      findByName: jest.fn().mockResolvedValue({ name: FEDERATION_EXTENSION_NAME, enabled: true }),
    };
    const documentDeclarations = {
      registerDocuments: jest.fn().mockResolvedValue(undefined),
    };
    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
    };

    const extension = new FederationExtension(
      extensionRepository as never,
      documentDeclarations as never,
      logger as never,
    );

    await extension.initialize();

    expect(extensionRepository.findByName).toHaveBeenCalledWith(FEDERATION_EXTENSION_NAME);
    expect(documentDeclarations.registerDocuments).toHaveBeenCalledWith([...FEDERATION_DOCUMENT_DECLARATIONS]);
    expect(FEDERATION_DOCUMENT_DECLARATIONS.map((d) => d.registry_id)).toEqual([4000, 4005, 4006, 4001, 4002, 4003, 4004]);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });
});
