import { describe, expect, it, vi } from 'vitest';

// Объявления кошельков капитала и образования тянут страницы .vue; реестр
// читает только их карточки, в этих случаях — пустые.
vi.mock('../../extensions/capital/install', () => ({ walletCards: [] }));
vi.mock('../../extensions/edubridge/install', () => ({ walletCards: [] }));

const { collectWalletCards } = await import('src/processes/init-installed-extensions/wallet-cards-registry');

/**
 * Кошельки программ на столе пайщика (05.12.2026). «Стол заказов» вынесен из
 * ядра в приложение каталога: в меню стола его имя — пакет
 * `@voskhod/marketplace`, а реестр карточек искал прежнее расширение `market`,
 * и кошельки w.mkt.* пайщику не показывались.
 */
const namesOf = (installed: string[]): string[] => collectWalletCards(installed).map((card) => card.wallet_name);

describe('кошельки программ на столе пайщика', () => {
  it('happy: [apps.frame.happy.57] установлен «Стол заказов» из каталога — стол показывает кошельки w.mkt.* после паевого кошелька', () => {
    const names = namesOf(['@voskhod/marketplace']);
    expect(names[0]).toBe('w.wal.share');
    expect(names).toEqual(
      expect.arrayContaining(['w.mkt.share', 'w.mkt.order', 'w.mkt.secure', 'w.mkt.due', 'w.mkt.invest']),
    );
  });

  it('break: [apps.frame.break.51] «Стола заказов» нет — кошельков w.mkt.* нет; прежнее имя расширения `market` карточек не даёт', () => {
    expect(namesOf([]).some((name) => name.startsWith('w.mkt.'))).toBe(false);
    expect(namesOf(['market']).some((name) => name.startsWith('w.mkt.'))).toBe(false);
  });
});
