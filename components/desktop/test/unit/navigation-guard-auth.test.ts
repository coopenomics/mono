import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { Router } from 'vue-router';

const m = vi.hoisted(() => ({
  desktops: {
    currentDesktop: { workspaces: [] } as any,
    loadedForUsername: '' as string | undefined,
    activeWorkspaceName: null as string | null,
    hasRouteAccess: vi.fn(() => false),
    workspaceNameFromRoute: vi.fn(() => undefined),
    gateRouteFor: vi.fn(() => null),
    selectDefaultWorkspace: vi.fn(),
    getDefaultPageRoute: vi.fn(() => null),
    syncActiveWorkspaceFromRoute: vi.fn(),
  },
  session: {
    isAuth: false,
    isFullyActive: false,
    username: '',
    currentUserAccount: undefined as unknown,
  },
  system: {
    info: {
      coopname: 'partner1',
      system_status: 'active',
      vars: { name: 'ПК Партнёр' },
    },
  },
  useDesktopStore: vi.fn(),
  useSessionStore: vi.fn(),
  useSystemStore: vi.fn(),
  rememberReturnAfterAuth: vi.fn(),
}));

vi.mock('src/entities/Desktop/model', () => ({
  useDesktopStore: (...args: unknown[]) => {
    m.useDesktopStore(...args);
    return m.desktops;
  },
}));
vi.mock('src/entities/Session', () => ({
  useSessionStore: (...args: unknown[]) => {
    m.useSessionStore(...args);
    return m.session;
  },
}));
vi.mock('src/entities/System/model', () => ({
  useSystemStore: (...args: unknown[]) => {
    m.useSystemStore(...args);
    return m.system;
  },
}));
vi.mock('src/shared/lib/navigation', () => ({
  rememberReturnAfterAuth: m.rememberReturnAfterAuth,
}));
vi.mock('@coopenomics/sdk', () => ({
  Zeus: {
    SystemStatus: {
      maintenance: 'maintenance',
      install: 'install',
      initialized: 'initialized',
    },
  },
}));

const { setupNavigationGuard } = await import('src/processes/navigation-guard-setup');

function createFakeRouter() {
  let guard: ((to: any, from: any, next: any) => Promise<void> | void) | null = null;
  const router = {
    beforeEach: vi.fn((fn: any) => {
      guard = fn;
    }),
    afterEach: vi.fn(),
    resolve: vi.fn((to: any) => ({ href: to.fullPath ?? '/partner1/soviet/agenda' })),
  } as unknown as Router;
  return {
    router,
    runGuard: async (to: any) => {
      const next = vi.fn();
      await guard?.(to, {}, next);
      return next;
    },
  };
}

describe('setupNavigationGuard — auth redirect и изоляция Pinia (FF5-8)', () => {
  beforeEach(() => {
    m.session.isAuth = false;
    m.session.isFullyActive = false;
    m.session.username = '';
    m.session.currentUserAccount = undefined;
    m.desktops.loadedForUsername = '';
    m.desktops.hasRouteAccess.mockReset().mockReturnValue(false);
    m.desktops.workspaceNameFromRoute.mockReset().mockReturnValue(undefined);
    m.desktops.gateRouteFor.mockReset().mockReturnValue(null);
    m.useDesktopStore.mockClear();
    m.useSessionStore.mockClear();
    m.useSystemStore.mockClear();
    m.rememberReturnAfterAuth.mockClear();
  });

  it('гость на маршруте с meta.requires без requiresAuth получает 401 и редирект на login-redirect', async () => {
    const { router, runGuard } = createFakeRouter();
    const res: { statusCode?: number } = {};
    setupNavigationGuard(router, res);

    const next = await runGuard({
      name: 'agenda',
      path: '/partner1/soviet/agenda',
      fullPath: '/partner1/soviet/agenda',
      params: { coopname: 'partner1' },
      query: {},
      meta: { requires: 'Agenda:read' },
      matched: [{ name: 'soviet' }, { name: 'agenda' }],
    });

    expect(res.statusCode).toBe(401);
    expect(next).toHaveBeenCalledWith({
      name: 'login-redirect',
      params: { coopname: 'partner1' },
    });
  });

  it('исключение requiresAuth: false сохраняет отказ 403 без редиректа на вход', async () => {
    const { router, runGuard } = createFakeRouter();
    const res: { statusCode?: number } = {};
    setupNavigationGuard(router, res);

    const next = await runGuard({
      name: 'exit-confirm',
      path: '/partner1/user/exit-confirm',
      params: { coopname: 'partner1' },
      query: {},
      meta: { requires: 'MembershipExit:confirm', requiresAuth: false },
      matched: [{ name: 'participant' }, { name: 'exit-confirm' }],
    });

    expect(res.statusCode).toBe(403);
    expect(next).toHaveBeenCalledWith({ name: 'permissionDenied', query: {} });
  });

  it('гость на доступном гостевом маршруте проходит без редиректа', async () => {
    const { router, runGuard } = createFakeRouter();
    const res: { statusCode?: number } = {};
    m.desktops.hasRouteAccess.mockReturnValue(true);
    setupNavigationGuard(router, res);

    const next = await runGuard({
      name: 'contacts',
      path: '/partner1/contacts',
      params: { coopname: 'partner1' },
      query: {},
      meta: { guest: true },
      matched: [{ name: 'contacts' }],
    });

    expect(res.statusCode).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('авторизованный пайщик без права получает 403 permissionDenied', async () => {
    const { router, runGuard } = createFakeRouter();
    const res: { statusCode?: number } = {};
    m.session.isAuth = true;
    m.session.username = 'member1';
    m.session.currentUserAccount = { username: 'member1' };
    m.desktops.loadedForUsername = 'member1';
    setupNavigationGuard(router, res);

    const next = await runGuard({
      name: 'agenda',
      path: '/partner1/soviet/agenda',
      params: { coopname: 'partner1' },
      query: {},
      meta: { requires: 'Agenda:read' },
      matched: [{ name: 'soviet' }, { name: 'agenda' }],
    });

    expect(res.statusCode).toBe(403);
    expect(next).toHaveBeenCalledWith({ name: 'permissionDenied', query: {} });
  });

  it('передаёт экземпляр Pinia запроса во все сторы гарда', () => {
    const { router } = createFakeRouter();
    const fakePinia = { _s: new Map() } as unknown as Pinia;
    setupNavigationGuard(router, null, fakePinia);

    expect(m.useDesktopStore).toHaveBeenCalledWith(fakePinia);
    expect(m.useSessionStore).toHaveBeenCalledWith(fakePinia);
    expect(m.useSystemStore).toHaveBeenCalledWith(fakePinia);
  });
});
