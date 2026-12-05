/**
 * Обновление приложения на странице (слово владельца 04.12.2026): обновление
 * идёт само — страница показывает его ход; ждёт председателя — его ответ; не
 * удалось или ещё не начато — кнопку. Прежде страница писала «Доступна 0.2.11»
 * без кнопки, пока узел уже устанавливал эту версию.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/shared/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}|${JSON.stringify(params)}` : key),
}));
vi.mock('src/shared/lib/utils/dates/timezone', () => ({ formatDateToLocalTimezone: () => '04.12.2026' }));
vi.mock('src/entities/CatalogApp', () => ({ awaitsFirstPayment: () => false, runsAfterCancel: () => false }));
vi.mock('@coopenomics/sdk', () => ({
  Zeus: {
    CatalogAppInstallPhase: { CHECK: 'CHECK', PULL: 'PULL', START: 'START', HEALTH: 'HEALTH', FRONTEND: 'FRONTEND' },
    CatalogAppInstallFailureReason: { HEALTHCHECK: 'HEALTHCHECK', DOWNLOAD: 'DOWNLOAD' },
  },
}));

const { catalogAppUpdateState, catalogAppVersions, firstInstallFailure, installFailureText, installPhaseLabel, installPhaseSteps } = await import(
  'src/widgets/CatalogApp/lib/presentation'
);

type Source = Parameters<typeof catalogAppUpdateState>[0];

const app = (over: Partial<Source> = {}): Source =>
  ({
    installedVersion: '0.2.10',
    lastActiveVersion: '0.2.11',
    rightsPending: false,
    installProgress: null,
    installFailure: null,
    enabled: true,
    ...over,
  }) as Source;

const progress = (phase: string, version: string | null = '0.2.11') =>
  ({ phase, version, startedAt: '2026-12-04T14:01:08.000Z' }) as unknown as Source['installProgress'];

describe('состояние обновления приложения каталога', () => {
  it('happy: узел устанавливает новую версию — «Обновляется до 0.2.11» с шагом', () => {
    const source = app({ installProgress: progress('HEALTH') });
    expect(catalogAppUpdateState(source, '0.2.11')).toEqual({ kind: 'updating', version: '0.2.11', phase: 'HEALTH' });
    expect(catalogAppVersions(source, '0.2.11').update).toBe('catalogApp.info.updating|{"version":"0.2.11"}');
  });

  it('happy: новая версия в каталоге, установка ещё не начата — доступна, с кнопкой «Обновить сейчас»', () => {
    expect(catalogAppUpdateState(app(), '0.2.11')).toEqual({ kind: 'available', version: '0.2.11' });
  });

  it('happy: установка кончилась — установлена версия каталога, обновление не требуется', () => {
    expect(catalogAppUpdateState(app({ installedVersion: '0.2.11' }), '0.2.11')).toEqual({ kind: 'upToDate' });
  });

  it('side: председатель нажал «Обновить» — узел сверяет версию, она ещё не названа: ход к версии каталога', () => {
    expect(catalogAppUpdateState(app({ installProgress: progress('CHECK', null) }), '0.2.11')).toEqual({
      kind: 'updating',
      version: '0.2.11',
      phase: 'CHECK',
    });
  });

  it('side: новая версия запрашивает права — ждёт согласия председателя', () => {
    const source = app({ rightsPending: true });
    expect(catalogAppUpdateState(source, '0.2.11')).toEqual({ kind: 'awaitsConsent', version: '0.2.11' });
    expect(catalogAppVersions(source, '0.2.11').update).toBe('catalogApp.info.updateAwaitsRights|{"version":"0.2.11"}');
  });

  it('side: приложение выключено — новая версия установится после включения, кнопки нет', () => {
    expect(catalogAppUpdateState(app({ enabled: false }), '0.2.11')).toEqual({ kind: 'afterEnable', version: '0.2.11' });
  });

  it('side: идущая установка важнее запроса прав и прошлой неудачи', () => {
    const source = app({
      installProgress: progress('PULL'),
      rightsPending: true,
      installFailure: { version: '0.2.11', reason: 'HEALTHCHECK', at: 't' } as unknown as Source['installFailure'],
    });
    expect(catalogAppUpdateState(source, '0.2.11')?.kind).toBe('updating');
  });

  it('break: попытка не удалась — причина и «Повторить сейчас»', () => {
    const source = app({ installFailure: { version: '0.2.11', reason: 'HEALTHCHECK', at: 't' } as unknown as Source['installFailure'] });
    expect(catalogAppUpdateState(source, '0.2.11')).toEqual({ kind: 'failed', version: '0.2.11', reason: 'HEALTHCHECK' });
    expect(catalogAppVersions(source, '0.2.11').update).toBe('catalogApp.info.updateFailed|{"version":"0.2.11"}');
    expect(installFailureText('HEALTHCHECK' as never)).toBe('catalogApp.update.reason.healthcheck');
  });

  it('break: неудача по версии, которая уже стоит, устарела — не показывается', () => {
    const source = app({
      installedVersion: '0.2.11',
      lastActiveVersion: '0.2.11',
      installFailure: { version: '0.2.11', reason: 'DOWNLOAD', at: 't' } as unknown as Source['installFailure'],
    });
    expect(catalogAppUpdateState(source, '0.2.11')).toEqual({ kind: 'upToDate' });
  });

  it('break: сверка по согласию на права у приложения последней версии — обновления нет, хода не показываем', () => {
    expect(
      catalogAppUpdateState(app({ installedVersion: '0.2.11', installProgress: progress('CHECK', null) }), '0.2.11'),
    ).toEqual({ kind: 'upToDate' });
  });

  it('break: приложение не установлено или каталог молчит — состояния нет', () => {
    expect(catalogAppUpdateState(app({ installedVersion: null }), '0.2.11')).toBeNull();
    expect(catalogAppUpdateState(app({ lastActiveVersion: null }), null)).toBeNull();
  });
});

describe('шаги установки версии', () => {
  it('happy: шаги по порядку оркестратора, сверка версии — не шаг установки', () => {
    expect(installPhaseSteps()).toEqual(['PULL', 'START', 'HEALTH', 'FRONTEND']);
    expect(installPhaseLabel('FRONTEND' as never)).toBe('catalogApp.update.phase.frontend');
  });
});

// 487-56, находка С8: неудачу первой установки показывал только экран
// обновления, экран установки крутил бегунок без конца.
describe('неудача первой установки', () => {
  const failure = { version: '0.1.0', reason: 'HEALTHCHECK', at: '2026-12-05T18:00:00.000Z' } as unknown as Source['installFailure'];

  it('happy: [apps.lifecycle.happy.04] приложение не получено узлом, попытки нет — причина неудачи показана', () => {
    expect(firstInstallFailure({ installed: false, installProgress: undefined, installFailure: failure })).toEqual({ version: '0.1.0', reason: 'HEALTHCHECK' });
  });

  it('side: [apps.lifecycle.side.06] новая попытка идёт либо приложение уже получено узлом — прежняя неудача не показана', () => {
    expect(firstInstallFailure({ installed: false, installProgress: progress('PULL', '0.1.0'), installFailure: failure })).toBeNull();
    expect(firstInstallFailure({ installed: true, installProgress: undefined, installFailure: failure })).toBeNull();
    expect(firstInstallFailure({ installed: false, installProgress: undefined, installFailure: undefined })).toBeNull();
  });
});
