import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

/**
 * Версии рамок приложений каталога (02.12.2026): оркестратор поставил новую
 * версию приложения. Закрытая рамка получает новый адрес сразу, открытая —
 * тот же тост, что у обновления ядра, и перезагружается только по «Обновить».
 */
const m = vi.hoisted(() => ({
  dismiss: vi.fn(),
  alerts: [] as Array<{ onApply: () => void; text: { title?: string; group?: string } }>,
}));
vi.mock('src/shared/api/alerts', () => ({
  UpdateAlert: (onApply: () => void, _onDismiss: unknown, text: { title?: string; group?: string }) => {
    m.alerts.push({ onApply, text });
    return m.dismiss;
  },
}));
vi.mock('src/shared/i18n', () => ({ t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params ?? {})}` }));

const { useAppFrames } = await import('src/entities/AppVersion/model/frames');

const PKG = '@voskhod/greetings';
const v = (version: string) => ({ version, src: `/v1/apps-frontend/voskhod/greetings/${version}/index.html`, html: '' });

describe('версии рамок приложений', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    m.alerts.length = 0;
    m.dismiss.mockReset();
  });

  it('happy: рамка не открыта — новая версия встаёт сразу, без тоста', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    expect(frames.current[PKG].version).toBe('0.2.0');
    expect(m.alerts).toHaveLength(0);
  });

  it('happy: рамка открыта — тост обновления ядра с текстом приложения; «Обновить» меняет адрес и закрывает тост', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    frames.opened(PKG);
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    expect(frames.current[PKG].version).toBe('0.1.9');
    expect(m.alerts).toHaveLength(1);
    expect(m.alerts[0].text.title).toContain('isolatedApp.update.title');
    expect(m.alerts[0].text.title).toContain('0.2.0');
    expect(m.alerts[0].text.group).toBe(`app-update:${PKG}`);
    m.alerts[0].onApply();
    expect(frames.current[PKG].version).toBe('0.2.0');
    expect(m.dismiss).toHaveBeenCalled();
  });

  it('happy: [apps.frame.happy.54] рамка не открыта — перечни операций ядра и таблиц цепи новой версии встают вместе с адресом', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Стол заказов', { ...v('0.2.18'), coreOperations: [], chainTables: [] });
    frames.offer(PKG, 'Стол заказов', { ...v('0.2.20'), coreOperations: ['getAccount'], chainTables: ['marketplace.orders'] });
    expect(frames.current[PKG].coreOperations).toEqual(['getAccount']);
    expect(frames.current[PKG].chainTables).toEqual(['marketplace.orders']);
  });

  it('side: [apps.frame.side.54] рамка открыта — до «Обновить» перечни прежней версии, после — новой', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Стол заказов', { ...v('0.2.18'), coreOperations: [] });
    frames.opened(PKG);
    frames.offer(PKG, 'Стол заказов', { ...v('0.2.20'), coreOperations: ['getAccount'] });
    expect(frames.current[PKG].coreOperations).toEqual([]);
    m.alerts[0].onApply();
    expect(frames.current[PKG].coreOperations).toEqual(['getAccount']);
  });

  it('side: повторный сигнал о той же версии — тост один', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    frames.opened(PKG);
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    expect(m.alerts).toHaveLength(1);
  });

  it('side: пайщик закрыл рамку, не нажав «Обновить», — следующее открытие уже в новой версии', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    frames.opened(PKG);
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    frames.closed(PKG);
    expect(frames.current[PKG].version).toBe('0.2.0');
  });

  it('break: две рамки одного приложения — версия ждёт, пока закрыты обе', () => {
    const frames = useAppFrames();
    frames.offer(PKG, 'Рассылки', v('0.1.9'));
    frames.opened(PKG);
    frames.opened(PKG);
    frames.offer(PKG, 'Рассылки', v('0.2.0'));
    frames.closed(PKG);
    expect(frames.current[PKG].version).toBe('0.1.9');
    frames.closed(PKG);
    expect(frames.current[PKG].version).toBe('0.2.0');
  });
});
