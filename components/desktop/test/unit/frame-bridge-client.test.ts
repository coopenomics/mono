/**
 * Клиент моста рамки из ui-kit (487-42). Кнопка «Создать шаблон» не доходила
 * до шапки стола: приложение передавало в setActions реактивный массив Vue,
 * а postMessage его не копирует (DataCloneError). Мост отправляет копию
 * обычными данными. Смену темы стол сообщает событием `theme`.
 */
import { describe, expect, it, vi } from 'vitest';
import { isProxy, reactive } from 'vue';

type Listener = (event: { source: unknown; data: unknown }) => void;
const listeners: Listener[] = [];
// Сообщения моста — только обработчики `message`; Quasar при загрузке вешает свои.
vi.stubGlobal('window', {
  addEventListener: (type: string, fn: Listener) => {
    if (type === 'message') listeners.push(fn);
  },
});

const { FrameBridge, applyFrameTheme, isDeclinedByMember, DECLINED_BY_MEMBER } = await import('@coopenomics/ui-kit/lib/frameBridge');

function harness() {
  const sent: unknown[] = [];
  // Стол-заглушка принимает сообщение как есть; тест проверяет, что в нём нет
  // реактивных объектов Vue — их браузер не копирует.
  const target = { postMessage: (message: unknown) => sent.push(message) };
  const bridge = new FrameBridge(target as unknown as Window);
  const deliver = (data: unknown) => listeners.forEach((fn) => fn({ source: target, data }));
  return { bridge, sent, deliver };
}

describe('клиент моста рамки', () => {
  it('break: реактивные параметры команды доходят до стола копией обычных данных', async () => {
    const { bridge, sent, deliver } = harness();
    const actions = reactive([{ id: 'create', label: 'Создать шаблон', icon: 'add', variant: 'primary' as const }]);
    const done = bridge.setActions(actions);
    expect(sent).toHaveLength(1);
    const message = sent[0] as { id: number; method: string; params: { actions: unknown[] } };
    expect(message.method).toBe('setActions');
    expect(isProxy(message.params)).toBe(false);
    expect(isProxy(message.params.actions)).toBe(false);
    expect(message.params.actions).toEqual([{ id: 'create', label: 'Создать шаблон', icon: 'add', variant: 'primary' }]);
    deliver({ coopBridge: 1, id: message.id, result: { shown: 1 } });
    await expect(done).resolves.toBeUndefined();
  });

  it('side: [apps.frame.side.declined] пайщик закрыл окно подписи — отказ с кодом, приложение распознаёт отказ пайщика', async () => {
    const { bridge, sent, deliver } = harness();
    const done = bridge.sign('hash-1');
    const message = sent[0] as { id: number };
    deliver({ coopBridge: 1, id: message.id, error: { message: 'Пайщик отказался от подписи', code: DECLINED_BY_MEMBER } });
    const error = await done.catch((e: unknown) => e);
    expect(isDeclinedByMember(error)).toBe(true);
    expect((error as Error).message).toBe('Пайщик отказался от подписи');
  });

  it('break: [apps.frame.break.declined] отказ стола без кода — обычная ошибка, приложение её показывает', async () => {
    const { bridge, sent, deliver } = harness();
    const done = bridge.sign('hash-1');
    const message = sent[0] as { id: number };
    deliver({ coopBridge: 1, id: message.id, error: { message: 'Документ не получен от ядра узла' } });
    const error = await done.catch((e: unknown) => e);
    expect(isDeclinedByMember(error)).toBe(false);
    expect((error as Error).message).toBe('Документ не получен от ядра узла');
  });

  it('happy: стол сообщает о смене темы — обработчик рамки получает тему', () => {
    const { bridge, deliver } = harness();
    const themes: unknown[] = [];
    bridge.on('theme', (theme) => themes.push(theme));
    deliver({ coopBridge: 1, event: 'theme', data: { mode: 'light', tokens: { '--p-canvas': '#fff' } } });
    expect(themes).toEqual([{ mode: 'light', tokens: { '--p-canvas': '#fff' } }]);
  });

  it('happy: [apps.frame.happy.53] тема стола в рамке — токены стола, высота шапки ноль: табы липнут к верхнему краю рамки', () => {
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    vi.stubGlobal('document', {
      documentElement: {
        style: { setProperty: (name: string, value: string) => props.set(name, value) },
        setAttribute: (name: string, value: string) => attrs.set(name, value),
      },
    });
    applyFrameTheme({ mode: 'dark', tokens: { '--p-canvas': '#111', '--p-topbar-h': '56px' } });
    expect(attrs.get('data-theme')).toBe('dark');
    expect(props.get('--p-canvas')).toBe('#111');
    expect(props.get('--p-topbar-h')).toBe('0px');
    vi.unstubAllGlobals();
  });
});
