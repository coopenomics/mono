import { describe, expect, it, vi } from 'vitest';

// Хранилище каталога тянет API расширений и режим сети; правило их не использует.
vi.mock('src/entities/Extension/api', () => ({ api: {} }));
vi.mock('src/entities/System/model', () => ({ useNetworkMode: () => ({}) }));

const { awaitsConsent } = await import('src/entities/CatalogApp/model/store');

/**
 * Запрос новых прав ядра на странице приложения каталога (487-37). Автоприём
 * новых прав включён всем приложениям (слово владельца 28.11.2026, повторено
 * 09.12.2026): узел расширяет согласие сам при установке версии, председателя
 * не спрашивают. Страница считала «ждёт согласия» как права версии сверх
 * согласованных и признак не учитывала — на стенде 5 «Стол заказов» показывал
 * «Разрешить и обновить», хотя узел ответа не ждал.
 */
const RIGHTS = {
  packageId: '@voskhod/marketplace',
  version: '0.2.29-dev.297',
  requested: { ports: [], chainActions: ['marketplace::addpayout', 'marketplace::sendpayout'] },
  granted: { ports: [], chainActions: ['marketplace::sendpayout'] },
  pending: null,
  pendingVersion: null,
  autoAccept: true,
  consentedBy: 'auto',
  consentedAt: '2026-12-04T14:47:41.004Z',
};

describe('страница приложения каталога — ждёт ли версия согласия председателя', () => {
  it('happy: [apps.consent.happy.32] автоприём включён и первое согласие дано — новые права версии согласия не ждут', () => {
    expect(awaitsConsent(RIGHTS as never)).toBe(false);
  });

  it('break: [apps.consent.break.23] автоприём выключен — права версии сверх согласованных ждут председателя', () => {
    expect(awaitsConsent({ ...RIGHTS, autoAccept: false } as never)).toBe(true);
  });

  it('side: [apps.consent.side.23] первая установка — согласия ещё нет, председатель отвечает и при включённом признаке', () => {
    expect(awaitsConsent({ ...RIGHTS, granted: { ports: [], chainActions: [] }, consentedBy: null, consentedAt: null } as never)).toBe(true);
  });
});
