import {
  EDUBRIDGE_CAPITAL_NARROWING_APP_PORT_NAME,
  EDUBRIDGE_DESKTOP_GRANTS_APP_PORT_NAME,
  EDUBRIDGE_EXIT_BLOCKERS_APP_PORT_NAME,
  EDUBRIDGE_GLOBAL_SEARCH_APP_PORT_NAME,
  EDUBRIDGE_OFFER_APP_PORT_NAME,
  EDUBRIDGE_PROCESS_CONTENT_APP_PORT_NAME,
  ProgramKey,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { EdubridgeRemote } from '~/extensions/apps-catalog-proxy/application/services/edubridge.remote';
import {
  AppPortEdubridgeDesktopGrants,
  EDUBRIDGE_DESKTOP_GRANTS_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-desktop-grants';
import { AppPortEdubridgeOffer, EDUBRIDGE_OFFER_PORT } from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-offer';
import {
  AppPortEdubridgeProcessContent,
  EDUBRIDGE_PROCESS_CONTENT_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-process-content';
import {
  AppPortEdubridgeExitBlockers,
  EDUBRIDGE_EXIT_BLOCKERS_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-exit-blockers';
import {
  AppPortEdubridgeGlobalSearch,
  EDUBRIDGE_GLOBAL_SEARCH_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-global-search';
import {
  AppPortEdubridgeCapitalNarrowing,
  EDUBRIDGE_CAPITAL_NARROWING_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-edubridge-capital-narrowing';
import { parseAppRegistries } from '~/extensions/apps-catalog-proxy/application/services/app-registries.service';

describe('порты и обратные вызовы «Стола образования» (@voskhod/edubridge)', () => {
  it('happy: имена портов приложения совпадают с константами @coopenomics/innercoop', () => {
    expect(EDUBRIDGE_DESKTOP_GRANTS_PORT).toBe(EDUBRIDGE_DESKTOP_GRANTS_APP_PORT_NAME);
    expect(EDUBRIDGE_OFFER_PORT).toBe(EDUBRIDGE_OFFER_APP_PORT_NAME);
    expect(EDUBRIDGE_PROCESS_CONTENT_PORT).toBe(EDUBRIDGE_PROCESS_CONTENT_APP_PORT_NAME);
    expect(EDUBRIDGE_EXIT_BLOCKERS_PORT).toBe(EDUBRIDGE_EXIT_BLOCKERS_APP_PORT_NAME);
    expect(EDUBRIDGE_GLOBAL_SEARCH_PORT).toBe(EDUBRIDGE_GLOBAL_SEARCH_APP_PORT_NAME);
    expect(EDUBRIDGE_CAPITAL_NARROWING_PORT).toBe(EDUBRIDGE_CAPITAL_NARROWING_APP_PORT_NAME);
  });

  it('happy: EdubridgeRemote пропускает @voskhod/edubridge и запрещает чужие пакеты и чужие расширения', async () => {
    const roleAssignments = {
      declare: jest.fn(),
      attach: jest.fn(),
      rolesOf: jest.fn(async () => ['edu_admin']),
      holdersOf: jest.fn(async () => ['alice']),
    };
    const walletWithdraw = { createWithdraw: jest.fn(async () => ({ hash: 'h1' })) };
    const payment = { findByHash: jest.fn(async () => null), findPayoutRequestByHash: jest.fn(async () => null) };
    const approvals = { list: jest.fn(async () => []) };
    const decline = { getDeclineReason: jest.fn(async () => 'reason') };

    const remote = new EdubridgeRemote(roleAssignments, walletWithdraw as never, payment as never, approvals, decline);

    await expect(remote.call('@voskhod/edubridge', 'roleAssignments', 'rolesOf', ['edubridge', 'alice'])).resolves.toEqual(['edu_admin']);
    await expect(remote.call('@voskhod/edubridge', 'decisionDeclineReason', 'getDeclineReason', ['voskhod', 1])).resolves.toBe('reason');
    await expect(remote.call('@voskhod/marketplace', 'roleAssignments', 'rolesOf', ['edubridge', 'alice'])).rejects.toThrow();
    await expect(remote.call('@voskhod/edubridge', 'roleAssignments', 'rolesOf', ['market', 'alice'])).rejects.toThrow();
  });

  it('happy: обратные вызовы отдают ответ приложения и мягко отступают без контейнера', async () => {
    const notConnected = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('not connected'); }) } as never;
    const connected = {
      callAppPort: jest.fn(async (port: string, method: string) => {
        if (port === EDUBRIDGE_DESKTOP_GRANTS_PORT) return ['EduCourse:read'];
        if (port === EDUBRIDGE_EXIT_BLOCKERS_PORT && method === 'blockers') return ['Ведёт курс'];
        if (port === EDUBRIDGE_EXIT_BLOCKERS_PORT && method === 'pendingReturns') return [{ wallet_name: 'w.edu.member', human_name: 'Возврат', amount: '10.0000 RUB' }];
        if (port === EDUBRIDGE_PROCESS_CONTENT_PORT) return { title: 'Курс', facts: [] };
        if (port === EDUBRIDGE_GLOBAL_SEARCH_PORT) return [{ key: 'k1', title: 'Иван', route: { name: 'edubridge-admin-registry' } }];
        if (port === EDUBRIDGE_CAPITAL_NARROWING_PORT) return [];
        return null;
      }),
    } as never;

    const grants = new AppPortEdubridgeDesktopGrants(connected);
    await expect(grants.resolveGrants({ coopname: 'voskhod', username: 'alice' })).resolves.toEqual(['EduCourse:read']);
    await expect(new AppPortEdubridgeDesktopGrants(notConnected).resolveGrants({ coopname: 'voskhod', username: 'alice' })).resolves.toEqual([]);

    await expect(new AppPortEdubridgeOffer(ProgramKey.EDUCATION, notConnected).generateOfferParameters('voskhod', 'alice')).resolves.toBeUndefined();
    await expect(new AppPortEdubridgeExitBlockers(connected).blockers('voskhod', 'alice')).resolves.toEqual(['Ведёт курс']);
    await expect(new AppPortEdubridgeExitBlockers(notConnected).blockers('voskhod', 'alice')).resolves.toEqual([]);
    await expect(new AppPortEdubridgeProcessContent(connected).content('h', 'voskhod', 'p.edu.access')).resolves.toEqual({ title: 'Курс', facts: [] });
    await expect(new AppPortEdubridgeProcessContent(notConnected).content('h', 'voskhod', 'p.edu.access')).resolves.toBeNull();

    const search = new AppPortEdubridgeGlobalSearch({ key: 'edubridge-members', title: 'Ученики', icon: 'groups', order: 40 }, connected);
    await expect(search.search('Иван', { coopname: 'voskhod', username: 'chair' }, 5)).resolves.toHaveLength(1);

    const narrowing = new AppPortEdubridgeCapitalNarrowing(
      connected,
      { findOne: jest.fn(async () => ({ packageId: '@voskhod/edubridge' })) } as never,
      { findByName: jest.fn(async () => ({ enabled: true, config: { capital_integration: true } })) } as never,
      { findOne: jest.fn(async () => ({ packageId: '@voskhod/edubridge', enabled: true })) } as never,
    );
    await narrowing.refreshOfferPolicy();
    expect(narrowing.filterPrograms([{ key: 'CAPITAL', extension_name: 'capital' } as never, { key: 'EDU', extension_name: 'edubridge' } as never])).toEqual(['EDU']);
    await expect(narrowing.filterGrants({ extensionName: 'capital', grants: ['Project:read'] }, { coopname: 'voskhod', username: 'alice' })).resolves.toEqual([]);
  });

  it('happy: parseAppRegistries разбирает назначаемые роли (assignableRoles)', () => {
    const parsed = parseAppRegistries({
      assignableRoles: [
        {
          key: 'edu_admin',
          title: 'Администратор образования',
          description: 'Ведёт курсы и группы',
          appTitle: 'Стол образования',
          permissions: [{ title: 'Курсы', access: 'write', rights: ['EduCourse:manage'] }],
        },
      ],
    });
    expect(parsed?.assignableRoles).toHaveLength(1);
    expect(parsed?.assignableRoles[0].key).toBe('edu_admin');
    expect(parsed?.assignableRoles[0].appTitle).toBe('Стол образования');
  });
});
