/**
 * Индикатор загрузки страницы (487-42, слово владельца 01.12.2026): полоса
 * вдоль верхнего края и курсор «идёт загрузка» — только для загрузки дольше
 * задержки; быстрые переходы индикатор не показывают. Одно состояние на окно:
 * полоса держится, пока не закончится последняя из загрузок.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const classes = new Set<string>();
vi.stubGlobal('window', {});
vi.stubGlobal('document', {
  // Vue при загрузке создаёт служебный <template>: заглушка без содержимого.
  createElement: () => ({}),
  documentElement: { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) } },
});

const { PAGE_LOADING_CLASS, PAGE_LOADING_DELAY_MS, pageLoadingVisible, startPageLoading, trackPageLoading } = await import(
  '@coopenomics/ui-kit/lib/pageLoading'
);

describe('индикатор загрузки страницы', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('side: загрузка короче задержки — индикатор не показывается', () => {
    const done = startPageLoading();
    vi.advanceTimersByTime(PAGE_LOADING_DELAY_MS - 50);
    done();
    vi.advanceTimersByTime(PAGE_LOADING_DELAY_MS);
    expect(pageLoadingVisible.value).toBe(false);
    expect(classes.has(PAGE_LOADING_CLASS)).toBe(false);
  });

  it('happy: долгая загрузка — полоса и курсор до конца последней загрузки', () => {
    const first = startPageLoading();
    const second = startPageLoading();
    vi.advanceTimersByTime(PAGE_LOADING_DELAY_MS + 10);
    expect(pageLoadingVisible.value).toBe(true);
    expect(classes.has(PAGE_LOADING_CLASS)).toBe(true);
    first();
    first();
    expect(pageLoadingVisible.value).toBe(true);
    second();
    expect(pageLoadingVisible.value).toBe(false);
    expect(classes.has(PAGE_LOADING_CLASS)).toBe(false);
  });

  it('break: загрузка завершилась отказом — индикатор снимается', async () => {
    const failing = trackPageLoading(Promise.reject(new Error('кусок кода не загружен')));
    vi.advanceTimersByTime(PAGE_LOADING_DELAY_MS + 10);
    expect(pageLoadingVisible.value).toBe(true);
    await expect(failing).rejects.toThrow('кусок кода не загружен');
    expect(pageLoadingVisible.value).toBe(false);
  });
});
