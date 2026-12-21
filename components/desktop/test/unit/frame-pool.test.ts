/**
 * Окна приложений каталога между переходами (487-46, слово владельца
 * 04.12.2026): одно окно на приложение, на все его столы; скрытое окно
 * работает, но подпись, операция с аккаунта и камера получают отказ.
 * Окно подписи поверх стола (выдача, очная приёмка) видимо и подписывает
 * как прежде — в каком бы столе пайщик ни был.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  anchorBox,
  hiddenFrameRefuses,
  hidePooledFrame,
  pooledFrames,
  resetPooledFrames,
  showPooledFrame,
} from 'src/widgets/IsolatedAppFrame/model/frame-pool';
import type { FrameView } from 'src/widgets/IsolatedAppFrame/model/frame-view';

const view = (packageId: string, workspace: string): FrameView => ({
  packageId,
  title: 'Стол заказов',
  html: '',
  src: '/v1/apps-frontend/voskhod/marketplace/0.2.15/index.html',
  workspace,
  pages: [],
  coreOperations: [],
  chainTables: [],
});

// Метка страницы — DOM-элемент; модели нужна только его идентичность.
const anchor = () => ({}) as HTMLElement;

describe('набор окон приложений каталога', () => {
  beforeEach(() => resetPooledFrames());

  it('[apps.frame-pool.desktop.happy.01] второй стол того же приложения — то же окно с новыми свойствами', () => {
    const customer = anchor();
    showPooledFrame(view('@voskhod/marketplace', 'market'), customer);
    const pvz = anchor();
    showPooledFrame(view('@voskhod/marketplace', 'market-pvz'), pvz);
    expect(pooledFrames()).toHaveLength(1);
    expect(pooledFrames()[0].view.workspace).toBe('market-pvz');
    expect(pooledFrames()[0].anchor).toBe(pvz);
  });

  it('[apps.frame-pool.desktop.side.01] уход со стола — окно скрыто, но остаётся; возврат — то же окно', () => {
    const first = anchor();
    showPooledFrame(view('@voskhod/marketplace', 'market'), first);
    hidePooledFrame('@voskhod/marketplace', first);
    expect(pooledFrames()).toHaveLength(1);
    expect(pooledFrames()[0].anchor).toBeNull();
    const again = anchor();
    showPooledFrame(view('@voskhod/marketplace', 'market'), again);
    expect(pooledFrames()).toHaveLength(1);
    expect(pooledFrames()[0].anchor).toBe(again);
  });

  it('[apps.frame-pool.desktop.side.02] новая метка встала раньше, чем ушла прежняя, — окно остаётся на новой', () => {
    const before = anchor();
    const after = anchor();
    showPooledFrame(view('@voskhod/marketplace', 'market'), before);
    showPooledFrame(view('@voskhod/marketplace', 'market-pvz'), after);
    hidePooledFrame('@voskhod/marketplace', before);
    expect(pooledFrames()[0].anchor).toBe(after);
  });

  it('[apps.frame-pool.desktop.side.03] окна разных приложений живут вместе, предела нет', () => {
    for (const name of ['marketplace', 'cardcoop', 'autoboard', 'ku', 'greetings']) {
      const a = anchor();
      showPooledFrame(view(`@voskhod/${name}`, name), a);
      hidePooledFrame(`@voskhod/${name}`, a);
    }
    expect(pooledFrames().map((f) => f.packageId)).toEqual([
      '@voskhod/marketplace',
      '@voskhod/cardcoop',
      '@voskhod/autoboard',
      '@voskhod/ku',
      '@voskhod/greetings',
    ]);
  });

  it('[apps.frame-pool.desktop.break.01] выход пайщика — окна прежнего пайщика удалены все', () => {
    showPooledFrame(view('@voskhod/marketplace', 'market'), anchor());
    showPooledFrame(view('@voskhod/cardcoop', 'cardcoop'), anchor());
    resetPooledFrames();
    expect(pooledFrames()).toHaveLength(0);
  });

  it('[apps.frame-pool.desktop.break.02] скрытое окно — отказ на подпись, операцию с аккаунта, камеру и окно реквизитов', () => {
    // Команда вне перечня исполнителей стола — запрос подписи документа.
    expect(hiddenFrameRefuses(true, 'sign', false)).toBe(true);
    expect(hiddenFrameRefuses(true, 'transact', true)).toBe(true);
    expect(hiddenFrameRefuses(true, 'scan', true)).toBe(true);
    expect(hiddenFrameRefuses(true, 'managePaymentMethods', true)).toBe(true);
  });

  it('[apps.frame-pool.desktop.side.04] скрытое окно — данные, лента, копирование и прочее выполняются', () => {
    for (const method of ['graphql', 'core', 'watch', 'copy', 'notify', 'setActions', 'navigate', 'download', 'requirePassport']) {
      expect(hiddenFrameRefuses(true, method, true)).toBe(false);
    }
  });

  it('[apps.frame-pool.desktop.happy.02] видимое окно — окно подписи поверх стола и страница стола — подписывает как прежде', () => {
    expect(hiddenFrameRefuses(false, 'sign', false)).toBe(false);
    expect(hiddenFrameRefuses(false, 'transact', true)).toBe(false);
    expect(hiddenFrameRefuses(false, 'scan', true)).toBe(false);
    expect(hiddenFrameRefuses(false, 'managePaymentMethods', true)).toBe(false);
  });

  it('[apps.frame-pool.desktop.side.05] метка без размера (скрыта вкладкой участка) — окна на экране нет', () => {
    expect(anchorBox({ top: 10, left: 20, width: 0, height: 300 })).toBeNull();
    expect(anchorBox(null)).toBeNull();
    expect(anchorBox({ top: 10.4, left: 20.6, width: 800, height: 600 })).toEqual({ top: 10, left: 21, width: 800, height: 600 });
  });

  it('[apps.frame-pool.desktop.side.06] метка ниже края экрана (строка роли участка над рамкой) — низ окна по краю экрана', () => {
    // экран 900, метка с 150 высотой 844 (экран минус шапка 56): без обрезки низ окна на 94 ниже края
    expect(anchorBox({ top: 150, left: 0, width: 1000, height: 844 }, 900)).toEqual({ top: 150, left: 0, width: 1000, height: 750 });
    // метка целиком на экране — размер прежний
    expect(anchorBox({ top: 56, left: 0, width: 1000, height: 844 }, 900)).toEqual({ top: 56, left: 0, width: 1000, height: 844 });
    // прокрутка стола подняла метку — окно растёт до края экрана
    expect(anchorBox({ top: 60, left: 0, width: 1000, height: 844 }, 900)).toEqual({ top: 60, left: 0, width: 1000, height: 840 });
  });
});
