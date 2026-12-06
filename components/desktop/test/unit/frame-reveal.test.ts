/**
 * Показ рамки приложения вместо каркаса загрузки (06.12.2026).
 *
 * По событию `load` страница приложения ещё в светлой теме Quasar: тему стола
 * она получает в ответе `init`. На тёмной теме стола пайщик видел белую
 * вспышку при первом входе и при переходе между приложениями. Рамка
 * открывается, когда тема уже применена.
 */
import { describe, expect, it } from 'vitest';
import {
  REVEAL_AFTER_INIT_MS,
  REVEAL_WITHOUT_BRIDGE_MS,
  createFrameReveal,
} from 'src/widgets/IsolatedAppFrame/model/frame-reveal';

/** Ручные часы: таймеры срабатывают только по `tick`. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        const id = next++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (id: unknown) => {
        timers.delete(id as number);
      },
    },
    tick(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
}

function setup() {
  const c = clock();
  let shown = 0;
  const reveal = createFrameReveal(() => {
    shown += 1;
  }, c.timers);
  return { c, reveal, shown: () => shown };
}

describe('показ рамки приложения в теме стола', () => {
  it('[apps.frame.reveal.happy.01] документ загружен — рамка скрыта, пока стол не ответил на init и приложение не прислало следующую команду', () => {
    const { reveal, shown } = setup();
    reveal.loaded();
    reveal.request('init');
    expect(shown()).toBe(0);
    reveal.initAnswered();
    expect(shown(), 'тема передана, приложение ещё не смонтировано').toBe(0);
    reveal.request('graphql');
    expect(shown()).toBe(1);
    reveal.request('graphql');
    expect(shown(), 'показ один раз за загрузку').toBe(1);
  });

  it('[apps.frame.reveal.side.01] приложение без запросов при старте — рамка открывается через запасной срок после init', () => {
    const { c, reveal, shown } = setup();
    reveal.loaded();
    reveal.initAnswered();
    c.tick(REVEAL_AFTER_INIT_MS - 1);
    expect(shown()).toBe(0);
    c.tick(1);
    expect(shown()).toBe(1);
  });

  it('[apps.frame.reveal.side.02] страница не зовёт init — каркас снимается через запасной срок после load', () => {
    const { c, reveal, shown } = setup();
    reveal.loaded();
    c.tick(REVEAL_WITHOUT_BRIDGE_MS - 1);
    expect(shown()).toBe(0);
    c.tick(1);
    expect(shown()).toBe(1);
  });

  it('[apps.frame.reveal.side.03] стол ответил на init раньше load — срок без моста не заводится, рамка ждёт команду приложения', () => {
    const { c, reveal, shown } = setup();
    reveal.initAnswered();
    reveal.loaded();
    c.tick(REVEAL_AFTER_INIT_MS - 1);
    expect(shown()).toBe(0);
    reveal.request('core');
    expect(shown()).toBe(1);
  });

  it('[apps.frame.reveal.break.01] новая версия грузится — снова каркас; таймер прежней загрузки рамку не открывает', () => {
    const { c, reveal, shown } = setup();
    reveal.loaded();
    reveal.initAnswered();
    reveal.request('graphql');
    expect(shown()).toBe(1);
    reveal.reset();
    reveal.loaded();
    reveal.request('graphql');
    expect(shown(), 'команда до ответа на init новой версии рамку не открывает').toBe(1);
    reveal.dispose();
    c.tick(REVEAL_WITHOUT_BRIDGE_MS);
    expect(shown(), 'рамка закрыта — таймеры сняты').toBe(1);
  });
});
