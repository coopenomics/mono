/**
 * Версии приложения каталога на странице (487-42, слово владельца 01.12.2026):
 * установленная на узле, действующая в каталоге и состояние обновления.
 * Установленная может отставать — обновление с новыми правами ждёт согласия
 * председателя.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/shared/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}|${JSON.stringify(params)}` : key),
}));
vi.mock('src/shared/lib/utils/dates/timezone', () => ({ formatDateToLocalTimezone: () => '01.12.2026' }));
vi.mock('src/entities/CatalogApp', () => ({ awaitsFirstPayment: () => false, runsAfterCancel: () => false }));
vi.mock('@coopenomics/sdk', () => ({ Zeus: {} }));

const { catalogAppPublisher, catalogAppVersions } = await import('src/widgets/CatalogApp/lib/presentation');

const app = (installedVersion: string | null, lastActiveVersion: string | null = null, rightsPending = false) => ({
  installedVersion,
  lastActiveVersion,
  rightsPending,
});

describe('версии приложения каталога', () => {
  it('happy: установлена последняя версия — обновление не требуется', () => {
    expect(catalogAppVersions(app('0.1.8'), '0.1.8')).toEqual({
      installed: '0.1.8',
      latest: '0.1.8',
      update: 'catalogApp.info.upToDate',
    });
  });

  it('side: в каталоге новее — доступно обновление с номером версии', () => {
    expect(catalogAppVersions(app('0.1.6'), '0.1.8').update).toBe('catalogApp.info.updateAvailable|{"version":"0.1.8"}');
  });

  it('side: обновление запрашивает новые права — ждёт согласия председателя', () => {
    expect(catalogAppVersions(app('0.1.6', null, true), '0.1.8').update).toBe(
      'catalogApp.info.updateAwaitsRights|{"version":"0.1.8"}',
    );
  });

  it('side: «о пакете» не загружено — версия в каталоге из строки витрины узла оператора', () => {
    expect(catalogAppVersions(app('0.1.8', '0.1.8'), null)).toEqual(
      expect.objectContaining({ latest: '0.1.8', update: 'catalogApp.info.upToDate' }),
    );
  });

  it('break: приложение не установлено или каталог молчит — сравнивать нечего, строки обновления нет', () => {
    expect(catalogAppVersions(app(null), '0.1.8')).toEqual({ installed: null, latest: '0.1.8', update: null });
    expect(catalogAppVersions(app('0.1.8'), null)).toEqual({ installed: '0.1.8', latest: null, update: null });
  });
});

// Издатель — сокращённое наименование кооператива (слово владельца 01.12.2026:
// на экране подписки стояло учётное имя voskhod).
describe('издатель приложения каталога', () => {
  it('happy: «о пакете» загружено — сокращённое наименование кооператива', () => {
    expect(catalogAppPublisher({ publisher: 'voskhod' }, { publisher: 'ПК «ВОСХОД»' })).toBe('ПК «ВОСХОД»');
  });

  it('break: каталог не ответил — учётное имя из строки витрины, не пусто', () => {
    expect(catalogAppPublisher({ publisher: 'voskhod' }, null)).toBe('voskhod');
    expect(catalogAppPublisher({ publisher: 'voskhod' }, { publisher: '' })).toBe('voskhod');
  });
});
