import { defineStore } from 'pinia'
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { createQueuedFlight, type QueuedFlight } from 'src/shared/lib/realtime/queued-flight'
import { api } from '../api'
import type { IAgenda, IGetAgendaInput } from './types';

const namespace = 'agendaStore';

const idOf = (item: IAgenda): string => String(item?.table?.id ?? '')

/** Вопросы из `items`, которых ещё нет в `loaded`. */
const notLoaded = (items: IAgenda[], loaded: IAgenda[]): IAgenda[] => {
  const loadedIds = new Set(loaded.map(idOf))
  return items.filter((item) => !loadedIds.has(idOf(item)))
}

function upsertAgendaList(list: IAgenda[], item: IAgenda): IAgenda[] {
  const targetId = idOf(item)
  if (!targetId) return list
  const idx = list.findIndex((existing) => idOf(existing) === targetId)
  if (idx < 0) return [item, ...list]
  const next = list.slice()
  next[idx] = item
  return next
}

function removeFromAgendaList(list: IAgenda[], targetId: string): IAgenda[] {
  return list.some((existing) => idOf(existing) === targetId)
    ? list.filter((existing) => idOf(existing) !== targetId)
    : list
}

function mergeWithNewerItems(
  incoming: IAgenda[],
  current: IAgenda[],
  itemAppliedSeq: Map<string, number>,
  seq: number,
): IAgenda[] {
  const currentById = new Map(current.map((item) => [idOf(item), item]))
  const result: IAgenda[] = []
  const seen = new Set<string>()
  for (const item of incoming) {
    const id = idOf(item)
    seen.add(id)
    if ((itemAppliedSeq.get(id) ?? 0) > seq) {
      const fresh = currentById.get(id)
      if (fresh) result.push(fresh)
    } else {
      result.push(item)
    }
  }
  for (const [id, itemSeq] of itemAppliedSeq.entries()) {
    if (itemSeq > seq && !seen.has(id)) {
      const fresh = currentById.get(id)
      if (fresh) result.unshift(fresh)
    }
  }
  return result
}

function createAgendaRefreshers(
  loadAgenda: (data: IGetAgendaInput, hidden: boolean) => Promise<IAgenda[]>,
  loadAgendaItem: (decisionId: number, hidden: boolean) => Promise<IAgenda | null>,
  refreshing: Ref<boolean>,
) {
  let lastRefreshOk = true
  const refreshFlight = createQueuedFlight<[IGetAgendaInput]>(
    async (data) => {
      try {
        await loadAgenda(data, true)
        lastRefreshOk = true
      } catch (e) {
        lastRefreshOk = false
        console.error('[agenda] обновление повестки не удалось', e)
      }
    },
    { onBusyChange: (busy) => { refreshing.value = busy } },
  )

  const refresh = async (data: IGetAgendaInput): Promise<boolean> => {
    await refreshFlight.run(data)
    return lastRefreshOk
  }

  const itemFlights = new Map<number, { flight: QueuedFlight<[]>; lastOk: boolean }>()

  const refreshItem = async (decisionId: number): Promise<boolean> => {
    let entry = itemFlights.get(decisionId)
    if (!entry) {
      const state = { lastOk: true, flight: null as unknown as QueuedFlight<[]> }
      state.flight = createQueuedFlight<[]>(
        async () => {
          try {
            await loadAgendaItem(decisionId, true)
            state.lastOk = true
          } catch (e) {
            state.lastOk = false
            console.error(`[agenda] обновление вопроса #${decisionId} не удалось`, e)
          }
        },
        {
          onBusyChange: (busy) => {
            if (!busy && itemFlights.get(decisionId) === state) itemFlights.delete(decisionId)
          },
        },
      )
      entry = state
      itemFlights.set(decisionId, entry)
    }
    await entry.flight.run()
    return entry.lastOk
  }

  return { refresh, refreshItem }
}

interface IAgendaStore {
  agenda: ComputedRef<IAgenda[]>
  loading: Ref<boolean>
  refreshing: Ref<boolean>
  loadAgenda: (data: IGetAgendaInput, hidden?: boolean) => Promise<IAgenda[]>;
  loadAgendaItem: (decisionId: number, hidden?: boolean) => Promise<IAgenda | null>;
  refresh: (data: IGetAgendaInput) => Promise<boolean>;
  refreshItem: (decisionId: number) => Promise<boolean>;
  insertCreated: (item: IAgenda) => void;
}

function pruneAppliedSeq(itemAppliedSeq: Map<string, number>, appliedSeq: number): void {
  for (const [id, itemSeq] of itemAppliedSeq.entries()) {
    if (itemSeq <= appliedSeq) itemAppliedSeq.delete(id)
  }
}

function createVisibleLoadTracker(loading: Ref<boolean>) {
  let count = 0
  return async <T>(hidden: boolean, run: () => Promise<T>): Promise<T> => {
    if (!hidden) {
      count += 1
      loading.value = true
    }
    try {
      return await run()
    } finally {
      if (!hidden) {
        count = Math.max(0, count - 1)
        loading.value = count > 0
      }
    }
  }
}

export const useAgendaStore = defineStore(namespace, (): IAgendaStore => {
  const loadedAgenda = ref<IAgenda[]>([])
  const loading = ref(false)
  const refreshing = ref(false)
  const createdBuffer = ref<IAgenda[]>([])
  const withVisibleLoad = createVisibleLoadTracker(loading)

  const agenda = computed<IAgenda[]>(() => {
    if (!createdBuffer.value.length) return loadedAgenda.value
    return [...notLoaded(createdBuffer.value, loadedAgenda.value), ...loadedAgenda.value]
  })

  let requestSeq = 0
  let appliedSeq = 0
  const itemAppliedSeq = new Map<string, number>()

  const loadAgenda = (data: IGetAgendaInput, hidden = false): Promise<IAgenda[]> => {
    const seq = ++requestSeq
    return withVisibleLoad(hidden, async () => {
      const loadedData = await api.loadAgenda(data)
      if (seq < appliedSeq) return loadedAgenda.value
      appliedSeq = seq
      loadedAgenda.value = mergeWithNewerItems(loadedData, loadedAgenda.value, itemAppliedSeq, seq)
      pruneAppliedSeq(itemAppliedSeq, appliedSeq)
      if (createdBuffer.value.length) createdBuffer.value = notLoaded(createdBuffer.value, loadedAgenda.value)
      return loadedAgenda.value
    })
  }

  const loadAgendaItem = (decisionId: number, hidden = false): Promise<IAgenda | null> => {
    const seq = ++requestSeq
    const key = String(decisionId)
    return withVisibleLoad(hidden, async () => {
      const item = await api.loadAgendaItem(decisionId)
      if (seq >= Math.max(appliedSeq, itemAppliedSeq.get(key) ?? 0)) {
        itemAppliedSeq.set(key, seq)
        loadedAgenda.value = item ? upsertAgendaList(loadedAgenda.value, item) : removeFromAgendaList(loadedAgenda.value, key)
        createdBuffer.value = removeFromAgendaList(createdBuffer.value, key)
      }
      return item
    })
  }

  const { refresh, refreshItem } = createAgendaRefreshers(loadAgenda, loadAgendaItem, refreshing)

  const insertCreated = (item: IAgenda): void => {
    if (!item?.table?.id) return
    const id = idOf(item)
    if (createdBuffer.value.some((existing) => idOf(existing) === id)) return
    if (loadedAgenda.value.some((existing) => idOf(existing) === id)) return
    createdBuffer.value = [item, ...createdBuffer.value]
  }

  return { agenda, loading, refreshing, loadAgenda, loadAgendaItem, refresh, refreshItem, insertCreated }
})
