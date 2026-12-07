/**
 * Режим подписки на события шины (06.12.2026, находка П6 аудита приложений
 * каталога): `envelope` — событие целиком, `core` — форма ядра.
 */
import { CORE_FORK_EVENT, deliveryOf, emitterOptionsOf } from './extension-events.module';
import type { BusEvent } from './bus-reader';

const action = {
  id: 'ev-1',
  seq: 7,
  topic: 'soviet',
  type: 'action::soviet::joincoop',
  blockNum: 120,
  data: { coopname: 'voskhod', data: { username: 'ivanov' } },
} as unknown as BusEvent;

const fork = { id: 'fork-9', seq: 8, topic: 'fork', type: 'fork', blockNum: 118, data: { block_num: '117' } } as unknown as BusEvent;

describe('deliveryOf — что получает обработчик события шины', () => {
  it('[apps.events.deliver.happy.01] по умолчанию — событие шины целиком под своим именем', () => {
    expect(deliveryOf(action)).toEqual({ name: 'action::soviet::joincoop', payload: action });
  });

  it('[apps.events.deliver.happy.02] режим core — запись действия, как в ядре: поля действия в payload.data', () => {
    const { name, payload } = deliveryOf(action, 'core');
    expect(name).toBe('action::soviet::joincoop');
    expect(payload).toEqual({ coopname: 'voskhod', data: { username: 'ivanov' } });
  });

  it('[apps.events.deliver.side.01] режим core — форк под именем ядра с номером блока из данных и номером события форка', () => {
    expect(deliveryOf(fork, 'core')).toEqual({ name: CORE_FORK_EVENT, payload: { block_num: 117, event_id: 'fork-9' } });
  });

  it('[apps.events.deliver.break.01] режим core — форк без номера в данных берёт номер блока события', () => {
    const bare = { ...fork, data: null } as unknown as BusEvent;
    expect(deliveryOf(bare, 'core')).toEqual({ name: CORE_FORK_EVENT, payload: { block_num: 118, event_id: 'fork-9' } });
  });
});

describe('ExtensionEventsModule.forRoot — настройки местной шины', () => {
  it('[apps.events.emitter.side.01] предел слушателей приложения передаётся в шину, подстановочные имена выключены всегда', () => {
    expect(emitterOptionsOf({ emitter: { maxListeners: 20, verboseMemoryLeak: true } })).toEqual({ maxListeners: 20, verboseMemoryLeak: true, wildcard: false });
    expect(emitterOptionsOf({})).toEqual({ wildcard: false });
  });
});
