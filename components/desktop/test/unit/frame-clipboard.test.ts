/**
 * Буфер обмена и камера рамки приложения каталога (04.12.2026, 487-46).
 *
 * Браузер закрывает буфер изолированной рамке политикой разрешений: кнопка
 * «Скопировать» в «Столе заказов» падала с ошибкой «The Clipboard API has been
 * blocked because of a permissions policy». Клиент моста подменяет запись в
 * буфер командой `copy` — кнопки приложений и Quasar `copyToClipboard`
 * работают без правок; сообщение о копировании показывает приложение, стол
 * второго тоста не добавляет (`silent`). Код с камеры клиент просит командой
 * `scan` и ждёт пайщика без предела.
 */
import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_MARK, parseBridgeRequest } from 'src/widgets/IsolatedAppFrame/model/bridge';

type Listener = (event: { source: unknown; data: unknown }) => void;
const listeners: Listener[] = [];
// Сообщения моста — только обработчики `message`; Quasar при загрузке вешает свои.
vi.stubGlobal('window', {
  addEventListener: (type: string, fn: Listener) => {
    if (type === 'message') listeners.push(fn);
  },
});

const { FrameBridge, installFrameClipboard } = await import('@coopenomics/ui-kit/lib/frameBridge');

type Sent = { id: number; method: string; params: Record<string, unknown> };

function harness() {
  const sent: Sent[] = [];
  const target = { postMessage: (message: Sent) => sent.push(message) };
  const bridge = new FrameBridge(target as unknown as Window);
  const reply = (index: number, payload: Record<string, unknown>) =>
    listeners.forEach((fn) => fn({ source: target, data: { coopBridge: 1, id: sent[index].id, ...payload } }));
  return { bridge, sent, reply };
}

/** Страница рамки: буфер браузера закрыт, у документа есть выделение. */
function page(selection = '') {
  const blocked = { writeText: vi.fn(async () => Promise.reject(new DOMException('blocked by permissions policy', 'NotAllowedError'))) };
  const nav = { clipboard: blocked } as unknown as Navigator;
  const nativeExec = vi.fn(() => true);
  const doc = {
    activeElement: null as unknown,
    execCommand: nativeExec,
    getSelection: () => ({ toString: () => selection }),
  } as unknown as Document;
  return { nav, doc, blocked, nativeExec };
}

const copy = (params: unknown) => parseBridgeRequest({ coopBridge: BRIDGE_MARK, id: 3, method: 'copy', params });

describe('apps.frame-clipboard — команда copy на столе', () => {
  it('happy: [apps.frame-clipboard.happy.01] подмена буфера просит копию без тоста стола', () => {
    expect(copy({ text: 'MKT-7F3A', silent: true })).toEqual({ id: 3, method: 'copy', params: { text: 'MKT-7F3A', silent: true } });
  });

  it('side: [apps.frame-clipboard.side.01] прямой вызов copy — с тостом стола, как прежде; признак только true', () => {
    for (const silent of [undefined, false, 'true', 1]) {
      expect(copy({ text: 'https://coop/feed.ics', silent })).toMatchObject({ params: { text: 'https://coop/feed.ics', silent: false } });
    }
  });

  it('break: [apps.frame-clipboard.break.01] признак тишины не спасает пустой или слишком длинный текст', () => {
    for (const text of ['', 'я'.repeat(4001), null]) expect(copy({ text, silent: true })).toEqual({ refusal: 'badRequest', id: 3 });
  });
});

describe('apps.frame-clipboard — подмена буфера в рамке', () => {
  it('happy: [apps.frame-clipboard.happy.02] navigator.clipboard.writeText (и Quasar copyToClipboard) копирует через стол', async () => {
    const { bridge, sent, reply } = harness();
    const { nav, doc, blocked } = page();
    installFrameClipboard(bridge, nav, doc);
    const done = nav.clipboard.writeText('MKT-7F3A');
    expect(sent.at(-1)).toMatchObject({ method: 'copy', params: { text: 'MKT-7F3A', silent: true } });
    reply(sent.length - 1, { result: { copied: true } });
    await expect(done).resolves.toBeUndefined();
    expect(blocked.writeText).not.toHaveBeenCalled();
  });

  it('side: [apps.frame-clipboard.side.02] запасной путь execCommand("copy") копирует выделение; прочие команды — браузеру', async () => {
    const { bridge, sent } = harness();
    const field = page();
    // Quasar без navigator.clipboard выделяет текст во временном поле и зовёт execCommand.
    (field.doc as unknown as { activeElement: unknown }).activeElement = { value: 'Р/с 40702810', selectionStart: 0, selectionEnd: 12 };
    installFrameClipboard(bridge, field.nav, field.doc);
    expect(field.doc.execCommand('copy')).toBe(true);
    expect(sent.at(-1)).toMatchObject({ method: 'copy', params: { text: 'Р/с 40702810', silent: true } });
    expect(field.doc.execCommand('insertText', false, 'x')).toBe(true);
    expect(field.nativeExec).toHaveBeenCalledWith('insertText', false, 'x');

    const selected = page('выделенный текст');
    installFrameClipboard(bridge, selected.nav, selected.doc);
    expect(selected.doc.execCommand('Copy')).toBe(true);
    expect(sent.at(-1)).toMatchObject({ params: { text: 'выделенный текст' } });
  });

  it('break: [apps.frame-clipboard.break.02] отказ стола — ошибка кнопки; пустое выделение не копируется; повторная подмена не множится; чтение закрыто', async () => {
    const { bridge, sent, reply } = harness();
    const { nav, doc } = page();
    installFrameClipboard(bridge, nav, doc);
    const failed = nav.clipboard.writeText('x');
    reply(sent.length - 1, { error: { message: 'Текст не скопирован в буфер обмена' } });
    await expect(failed).rejects.toThrow('Текст не скопирован в буфер обмена');
    const before = sent.length;
    expect(doc.execCommand('copy')).toBe(false);
    expect(sent).toHaveLength(before);
    const installed = nav.clipboard;
    installFrameClipboard(bridge, nav, doc);
    expect(nav.clipboard).toBe(installed);
    await expect(nav.clipboard.readText()).rejects.toThrow();
  });
});

describe('apps.frame-camera — клиент моста scan', () => {
  it('happy: [apps.frame-camera.happy.04] код с камеры стола: виды кодов и подсказка уходят столу, код возвращается', async () => {
    vi.useFakeTimers();
    const { bridge, sent, reply } = harness();
    const done = bridge.scan({ formats: ['ean_13', 'qr_code'], hint: 'Наведите камеру на этикетку' });
    expect(sent.at(-1)).toMatchObject({ method: 'scan', params: { formats: ['ean_13', 'qr_code'], hint: 'Наведите камеру на этикетку' } });
    // Пайщик наводит камеру сколько угодно: у команды нет предела ожидания.
    vi.advanceTimersByTime(10 * 60_000);
    reply(sent.length - 1, { result: { code: '4601234567890' } });
    await expect(done).resolves.toBe('4601234567890');
    vi.useRealTimers();
  });

  it('side: [apps.frame-camera.side.04] пайщик закрыл окно камеры — null без ошибки; без параметров — пустой запрос', async () => {
    const { bridge, sent, reply } = harness();
    const done = bridge.scan();
    expect(sent.at(-1)).toMatchObject({ method: 'scan', params: {} });
    reply(sent.length - 1, { result: { code: null } });
    await expect(done).resolves.toBeNull();
  });

  it('break: [apps.frame-camera.break.04] стол отказал (нет права камеры, старый стол) — ошибка с причиной', async () => {
    const { bridge, sent, reply } = harness();
    const done = bridge.scan();
    reply(sent.length - 1, { error: { message: 'Приложению не разрешена камера' } });
    await expect(done).rejects.toThrow('Приложению не разрешена камера');
  });
});
