import { defineStore } from 'pinia'
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { api } from '../api'
import type { IAgenda, IGetAgendaInput } from './types';

const namespace = 'agendaStore';

const idOf = (item: IAgenda): string => String(item?.table?.id ?? '')

/** Вопросы из `items`, которых ещё нет в `loaded`. */
const notLoaded = (items: IAgenda[], loaded: IAgenda[]): IAgenda[] => {
  const loadedIds = new Set(loaded.map(idOf))
  return items.filter((item) => !loadedIds.has(idOf(item)))
}

/**
 * Коалесинг фонового обновления повестки на уровне стора: если один запрос
 * уже летит (например, от другого экрана при переходе /agenda -> /agenda/:id),
 * повторный `refresh()` заказывает ровно одно хвостовое перечитывание и
 * возвращает его промис, а не завершается сразу устаревшим состоянием.
 */
function createQueuedRefresh(
  execute: (data: IGetAgendaInput) => Promise<void>,
  refreshing: Ref<boolean>,
): (data: IGetAgendaInput) => Promise<void> {
  let inFlight: Promise<void> | null = null
  let queued: { data: IGetAgendaInput; promise: Promise<void>; resolve: () => void } | null = null

  const run = (data: IGetAgendaInput): Promise<void> => {
    refreshing.value = true
    inFlight = execute(data).finally(() => {
      inFlight = null
      if (queued) {
        const next = queued
        queued = null
        void run(next.data).then(next.resolve)
      } else {
        refreshing.value = false
      }
    })
    return inFlight
  }

  return (data: IGetAgendaInput): Promise<void> => {
    if (!inFlight) return run(data)
    if (!queued) {
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      queued = { data, promise, resolve }
    } else {
      queued.data = data
    }
    return queued.promise
  }
}

interface IAgendaStore {
  agenda: ComputedRef<IAgenda[]>
  loading: Ref<boolean>
  refreshing: Ref<boolean>
  loadAgenda: (data: IGetAgendaInput, hidden?: boolean) => Promise<IAgenda[]>;
  refresh: (data: IGetAgendaInput) => Promise<void>;
  insertCreated: (item: IAgenda) => void;
}

export const useAgendaStore = defineStore(namespace, (): IAgendaStore => {
  // Authoritative-список из getAgenda (поллинг).
  const loadedAgenda = ref<IAgenda[]>([])
  const loading = ref(false)
  // Оптимистично вставленные вопросы, которых ещё нет в loadedAgenda: бэкенд
  // вернул созданный вопрос сразу после публикации (с settle-паузой), но
  // getAgenda-поллинг его ещё не отдаёт — лаг индексации блокчейна парсером.
  // Держим в буфере до подтверждения, чтобы вопрос не «мигал» (появился из
  // publish → исчез на ближайшем поллинге → снова появился).
  const createdBuffer = ref<IAgenda[]>([])

  // Итоговая повестка: ещё не подтверждённые из буфера (сверху) + authoritative.
  const agenda = computed<IAgenda[]>(() => {
    if (!createdBuffer.value.length) return loadedAgenda.value
    return [...notLoaded(createdBuffer.value, loadedAgenda.value), ...loadedAgenda.value]
  })

  // Запросы повестки идут внахлёст (первая загрузка экрана, живое обновление,
  // дозагрузка после действия). Ответ более раннего запроса, пришедший позже,
  // затёр бы свежий список старым — применяем только ответ новее последнего применённого.
  let requestSeq = 0
  let appliedSeq = 0

  const loadAgenda = async (data: IGetAgendaInput, hidden = false): Promise<IAgenda[]> => {
    const seq = ++requestSeq
    // Скрытое обновление (живая повестка, дозагрузка после действия) флаг загрузки
    // не трогает. Прежде оно сбрасывало его в начале и в конце — и гасило каркас
    // идущей первой загрузки: страница вопроса, открытая из оповещения о новом
    // решении, на миг показывала «вопроса нет», пока список ещё грузился (16.10.2026).
    try {
      if (!hidden) loading.value = true
      const loadedData = await api.loadAgenda(data);
      if (seq < appliedSeq) {
        if (!hidden) loading.value = false
        return loadedAgenda.value;
      }
      appliedSeq = seq
      loadedAgenda.value = loadedData;
      // Подтверждённые вопросы убираем из буфера: authoritative-данные пришли.
      if (createdBuffer.value.length) createdBuffer.value = notLoaded(createdBuffer.value, loadedData)
      if (!hidden) loading.value = false
      return loadedData;
    } catch (error) {
      if (!hidden) loading.value = false
      throw error;
    }
  };

  // Фоновое обновление повестки: живая лента и дозагрузка после действия пайщика.
  // Ошибку наружу не отдаём: обновление списка фоновое, и его падение не должно
  // выглядеть как несостоявшееся действие пайщика (см. C28-41 — из-за этого
  // таймаут обновления показывался как провал голоса).
  const refreshing = ref(false)

  const refresh = createQueuedRefresh(async (data: IGetAgendaInput) => {
    try {
      await loadAgenda(data, true)
    } catch (e) {
      console.error('[agenda] обновление повестки не удалось', e)
    }
  }, refreshing)

  // Оптимистично добавляет только что созданный вопрос (из ответа publish).
  const insertCreated = (item: IAgenda): void => {
    if (!item?.table?.id) return
    const id = idOf(item)
    if (createdBuffer.value.some((existing) => idOf(existing) === id)) return
    if (loadedAgenda.value.some((existing) => idOf(existing) === id)) return
    createdBuffer.value = [item, ...createdBuffer.value]
  }

  return {
    agenda,
    loading,
    refreshing,
    loadAgenda,
    refresh,
    insertCreated
  }
})
