/**
 * Читатель шины событий узла (487-42): порядок, закладка, повторы, пропуск.
 * Redis подменён потоками в памяти.
 */
import { BUS_GAP_EVENT, BusReader, MemoryCursorStore, parseBusEntry, type BusEvent, type BusRedis, type StreamEntry } from './bus-reader';

/** Потоки в памяти: записи с идентификаторами по возрастанию. */
class FakeBus implements BusRedis {
  streams = new Map<string, StreamEntry[]>();
  failNext: Error | null = null;

  add(stream: string, entryId: string, fields: Record<string, string>): void {
    const list = this.streams.get(stream) ?? [];
    list.push([entryId, Object.entries(fields).flat()]);
    this.streams.set(stream, list);
  }

  async xread(streams: string[], cursors: string[]): Promise<Array<[string, StreamEntry[]]> | null> {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
    const num = (id: string) => Number(id.split('-')[0]) * 1000 + Number(id.split('-')[1] ?? 0);
    const out: Array<[string, StreamEntry[]]> = [];
    streams.forEach((stream, i) => {
      const entries = (this.streams.get(stream) ?? []).filter(([id]) => num(id) > num(cursors[i]));
      if (entries.length > 0) out.push([stream, entries]);
    });
    return out.length > 0 ? out : null;
  }

  async last(stream: string): Promise<StreamEntry | null> {
    const list = this.streams.get(stream) ?? [];
    return list[list.length - 1] ?? null;
  }
}

const event = (id: string, type: string, seq: number, extra: Record<string, string> = {}) => ({
  id,
  type,
  seq: String(seq),
  data: JSON.stringify({ n: seq }),
  ...extra,
});

function harness(topics = ['core']) {
  const bus = new FakeBus();
  const cursors = new MemoryCursorStore();
  const got: BusEvent[] = [];
  let failOn: string | null = null;
  const reader = new BusReader({
    redis: bus,
    streamPrefix: 'bus:voskhod:',
    topics,
    cursors,
    log: () => undefined,
    handle: async (e) => {
      if (failOn !== null && e.id === failOn) throw new Error('обработчик упал');
      got.push(e);
    },
  });
  return { bus, cursors, got, reader, failOnce: (id: string | null) => void (failOn = id) };
}

describe('parseBusEntry', () => {
  it('happy: запись потока разбирается в событие с данными, блоком и номером', () => {
    const e = parseBusEntry('chain', ['id', 'e1', 'type', 'delta::soviet::decisions', 'seq', '7', 'blocknum', '100', 'subject', 's', 'data', '{"a":1}', 'time', 'T']);
    expect(e).toEqual({ topic: 'chain', id: 'e1', type: 'delta::soviet::decisions', subject: 's', blockNum: 100, time: 'T', seq: 7, data: { a: 1 } });
  });

  it('side: испорченные данные события дают null, а не падение читателя', () => {
    expect(parseBusEntry('core', ['id', 'e1', 'type', 't', 'data', '{не json']).data).toBeNull();
  });
});

describe('BusReader', () => {
  it('happy: первое чтение начинается с конца потока — прошлые события приложение не получает', async () => {
    const h = harness();
    h.bus.add('bus:voskhod:core', '1-0', event('old', 'participant::registered', 1));
    await h.reader.init();
    expect(await h.cursors.load('core')).toBe('1-0|1');
    h.bus.add('bus:voskhod:core', '2-0', event('new', 'participant::registered', 2));
    expect(await h.reader.poll()).toBe(1);
    expect(h.got.map((e) => e.id)).toEqual(['new']);
    expect(await h.cursors.load('core')).toBe('2-0|2');
  });

  it('happy: события обрабатываются по порядку, закладка двигается после каждого', async () => {
    const h = harness();
    await h.reader.init();
    for (let n = 1; n <= 3; n += 1) h.bus.add('bus:voskhod:core', `${n}-0`, event(`e${n}`, 'participant::registered', n));
    await h.reader.poll();
    expect(h.got.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(await h.cursors.load('core')).toBe('3-0|3');
  });

  it('break: обработчик упал — закладка не двигается, событие получено снова и не потеряно', async () => {
    const h = harness();
    await h.reader.init();
    h.bus.add('bus:voskhod:core', '1-0', event('e1', 't', 1));
    h.bus.add('bus:voskhod:core', '2-0', event('e2', 't', 2));
    h.failOnce('e2');
    await expect(h.reader.poll()).rejects.toThrow('обработчик упал');
    expect(await h.cursors.load('core')).toBe('1-0|1');
    h.failOnce(null);
    await h.reader.poll();
    expect(h.got.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('side: повтор издателя (одно событие в двух записях потока) обработчик получает один раз', async () => {
    const h = harness();
    await h.reader.init();
    h.bus.add('bus:voskhod:core', '1-0', event('e1', 't', 1));
    h.bus.add('bus:voskhod:core', '2-0', event('e1', 't', 2));
    await h.reader.poll();
    expect(h.got.map((e) => e.id)).toEqual(['e1']);
    // Закладка прошла обе записи: повтор не читается снова.
    expect(await h.cursors.load('core')).toBe('2-0|2');
  });

  it('happy: перезапуск приложения продолжает чтение с сохранённой закладки', async () => {
    const h = harness();
    await h.cursors.save('core', '2-0|2');
    for (let n = 1; n <= 4; n += 1) h.bus.add('bus:voskhod:core', `${n}-0`, event(`e${n}`, 't', n));
    await h.reader.init();
    await h.reader.poll();
    expect(h.got.map((e) => e.id)).toEqual(['e3', 'e4']);
  });

  it('break: разрыв номеров — события стёрты до чтения: приложение получает сигнал пропуска перед следующим событием', async () => {
    const h = harness();
    await h.cursors.save('core', '2-0|2');
    // События 3–5 стёрты обрезкой потока по сроку хранения.
    h.bus.add('bus:voskhod:core', '6-0', event('e6', 't', 6));
    await h.reader.init();
    await h.reader.poll();
    expect(h.got.map((e) => e.type)).toEqual([BUS_GAP_EVENT, 't']);
    expect(h.got[0].data).toEqual({ topic: 'core', lastSeq: 2, nextSeq: 6 });
  });

  it('side: поток заведён заново (номера начались с начала) — тоже сигнал пропуска', async () => {
    const h = harness();
    await h.cursors.save('core', '0-0|40');
    h.bus.add('bus:voskhod:core', '9-0', event('e1', 't', 1));
    await h.reader.init();
    await h.reader.poll();
    expect(h.got[0].type).toBe(BUS_GAP_EVENT);
  });

  it('side: две темы читаются одним запросом, у каждой своя закладка', async () => {
    const h = harness(['chain', 'core']);
    await h.reader.init();
    h.bus.add('bus:voskhod:chain', '1-0', event('c1', 'fork', 1, { blocknum: '90' }));
    h.bus.add('bus:voskhod:core', '1-0', event('k1', 'participant::registered', 1));
    await h.reader.poll();
    expect(h.got.map((e) => `${e.topic}:${e.id}`).sort()).toEqual(['chain:c1', 'core:k1']);
    expect(h.got.find((e) => e.id === 'c1')?.blockNum).toBe(90);
    expect(await h.cursors.load('chain')).toBe('1-0|1');
    expect(await h.cursors.load('core')).toBe('1-0|1');
  });

  it('break: сбой чтения Redis поднимается вызывающему, закладка цела — цикл повторит чтение', async () => {
    const h = harness();
    await h.reader.init();
    h.bus.failNext = new Error('NOAUTH');
    await expect(h.reader.poll()).rejects.toThrow('NOAUTH');
    h.bus.add('bus:voskhod:core', '1-0', event('e1', 't', 1));
    await h.reader.poll();
    expect(h.got.map((e) => e.id)).toEqual(['e1']);
  });
});
