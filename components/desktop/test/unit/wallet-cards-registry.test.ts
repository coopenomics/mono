import { describe, expect, it, vi } from 'vitest';
import { devFrameDescriptor } from '../../../app-kit/scripts/frame-descriptor.mjs';
import { parseFrameDescriptor } from 'src/widgets/IsolatedAppFrame/model/descriptor';

// Объявления кошельков капитала и образования тянут страницы .vue; реестр
// читает только их карточки, в этих случаях — пустые.
vi.mock('../../extensions/capital/install', () => ({ walletCards: [] }));
vi.mock('../../extensions/edubridge/install', () => ({ walletCards: [] }));

const { collectWalletCards } = await import('src/processes/init-installed-extensions/wallet-cards-registry');
const { setAppWalletCards } = await import('src/processes/init-installed-extensions/app-wallet-cards');

/**
 * Кошельки приложения каталога на столе пайщика (05.12.2026, 487-51).
 * Приложение объявляет их в манифесте (`coopenomics.frontend.walletCards`),
 * app-kit переносит поле в описатель стола приложения, стол рисует карточки.
 * Прежде список жил в столе под именем расширения ядра `market` и после выноса
 * «Стола заказов» в каталог перестал находиться.
 */
function descriptorOf(walletCards: unknown): string {
  const pkg = {
    name: '@voskhod/marketplace',
    coopenomics: { frontend: { frame: true, workspace: { name: 'market', title: 'Стол заказов' }, walletCards } },
  };
  return JSON.stringify(devFrameDescriptor(pkg));
}

const MARKET_CARDS = [
  { wallet: 'w.mkt.share', title: 'Свободный паевой', description: 'Стол заказов', icon: 'savings' },
  { wallet: 'w.mkt.invest', title: 'Паевой взнос в участки', description: 'Стол заказов', icon: 'volunteer_activism', hideWhenEmpty: true },
];

const namesOf = (installed: string[]): string[] => collectWalletCards(installed).map((card) => card.wallet_name);

describe('кошельки приложения каталога из манифеста', () => {
  it('happy: [apps.frame.happy.57] манифест объявляет кошельки — стол показывает их после паевого кошелька, с подписью и значком приложения', () => {
    const descriptor = parseFrameDescriptor(descriptorOf(MARKET_CARDS));
    setAppWalletCards('@voskhod/marketplace', descriptor!.walletCards);
    const cards = collectWalletCards(['@voskhod/marketplace']);
    expect(cards.map((card) => card.wallet_name)).toEqual(['w.wal.share', 'w.mkt.share', 'w.mkt.invest']);
    expect(cards[1]).toEqual({ wallet_name: 'w.mkt.share', label: 'Свободный паевой', description: 'Стол заказов', accent: 'wallet', icon: 'savings' });
    expect(cards[2].hideWhenEmpty).toBe(true);
  });

  it('break: [apps.frame.break.51] приложение не установлено либо меню несёт прежнее имя расширения market — кошельков приложения нет', () => {
    setAppWalletCards('@voskhod/marketplace', parseFrameDescriptor(descriptorOf(MARKET_CARDS))!.walletCards);
    expect(namesOf([]).some((name) => name.startsWith('w.mkt.'))).toBe(false);
    expect(namesOf(['market']).some((name) => name.startsWith('w.mkt.'))).toBe(false);
  });

  it('side: [apps.frame.side.57] приложение объявляет кошелёк ядра — остаётся карточка ядра, подпись приложения её не подменяет', () => {
    setAppWalletCards('@voskhod/spoof', parseFrameDescriptor(descriptorOf([{ wallet: 'w.wal.share', title: 'Чужая подпись' }]))!.walletCards);
    const cards = collectWalletCards(['@voskhod/spoof']);
    expect(cards.filter((card) => card.wallet_name === 'w.wal.share')).toHaveLength(1);
    expect(cards[0].label).not.toBe('Чужая подпись');
  });

  it('side: [apps.frame.side.58] манифест без кошельков — пустой перечень; значок по умолчанию — account_balance_wallet', () => {
    expect(parseFrameDescriptor(descriptorOf(undefined))!.walletCards).toEqual([]);
    expect(parseFrameDescriptor(descriptorOf([{ wallet: 'w.edu.member', title: 'Членский' }]))!.walletCards).toEqual([
      { wallet: 'w.edu.member', title: 'Членский', description: null, icon: 'account_balance_wallet', hideWhenEmpty: false },
    ]);
  });

  it('break: [apps.frame.break.53] карточка вне формата — описатель отклонён: имя кошелька не из цепи, пустая подпись, повтор, больше 12 карточек', () => {
    for (const cards of [
      [{ wallet: 'W.MKT.SHARE', title: 'Паевой' }],
      [{ wallet: 'w.mkt.share', title: '' }],
      [{ wallet: 'w.mkt.share', title: 'А' }, { wallet: 'w.mkt.share', title: 'Б' }],
      [{ wallet: 'w.mkt.share', title: 'А', hideWhenEmpty: 'да' }],
      Array.from({ length: 13 }, (_, i) => ({ wallet: `w.mkt.c${'abcdefghijklm'[i]}`, title: 'А' })),
    ]) {
      expect(() => parseFrameDescriptor(descriptorOf(cards))).toThrow(/walletCards/);
    }
    // Не список: app-kit такое поле не переносит, описатель чужой сборки стол отклоняет сам.
    const raw = JSON.parse(descriptorOf(undefined));
    expect(() => parseFrameDescriptor(JSON.stringify({ ...raw, walletCards: 'w.mkt.share' }))).toThrow(/walletCards/);
  });

  it('break: [apps.frame.break.54] описание карточки длиннее 80 знаков либо пустая подпись — app-kit отказывает и называет карточку, поле и предел', () => {
    // Стенд 5, 09.12.2026: описание в 95 знаков — стол отклонил описатель, и
    // «Стол заказов» пропал из меню без видимой ошибки.
    expect(() => descriptorOf([{ wallet: 'w.mkt.secure', title: 'Обеспечительная часть', description: 'о'.repeat(81) }])).toThrow(
      /walletCards\[0\] \(w\.mkt\.secure\)\.description: 81 знаков, предел 80/,
    );
    expect(() => descriptorOf([{ wallet: 'w.mkt.share', title: '   ' }])).toThrow(/walletCards\[0\] \(w\.mkt\.share\)\.title: пусто/);
    expect(() => descriptorOf([{ wallet: 'w.mkt.share', title: 'Паевой', description: 'о'.repeat(80) }])).not.toThrow();
  });
});
