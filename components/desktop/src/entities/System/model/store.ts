import { defineStore } from 'pinia';
import { ref, Ref, triggerRef, computed, ComputedRef } from 'vue';
import { api } from '../api';
import type { INodeSyncState, ISystemInfo } from '../types';
import { Zeus } from '@coopenomics/sdk';
import {
  diagnoseNodeSyncFailure,
  probeSiteReachable,
  type ConnectionFailure,
} from './nodeSyncFailure';

const namespace = 'systemStore';

// Константы для экспоненциального backoff
const BASE_INTERVAL_MS = 30000; // Базовый интервал 30 секунд (было 10)
// Потолок backoff. Дальше растить нечего: сводка нужна сразу, как узел
// вернётся, а один запрос раз в полминуты узел не нагружает.
const MAX_INTERVAL_MS = 30000;
const BACKOFF_MULTIPLIER = 2; // Множитель для backoff
/**
 * Пока рабочий стол закрыт (узел молчит или догоняет цепь), состояние
 * проверяется часто и без backoff: пайщик сидит перед заглушкой и ждёт, а
 * восстановление иначе замечалось бы через полминуты и позже. Запрос дешёвый —
 * узел отдаёт уже посчитанное состояние, без обращения к базе и цепи.
 */
const BLOCKED_INTERVAL_MS = 3000;

interface ISystemStore {
  info: Ref<ISystemInfo>;
  backendAvailable: Ref<boolean>;
  syncState: Ref<INodeSyncState | null>;
  connectionFailure: Ref<ConnectionFailure | null>;
  loadSystemInfo: () => Promise<void>;
  loadNodeSyncState: () => Promise<void>;
  applyServerNodeSyncState: (state: INodeSyncState) => void;
  startSystemMonitoring: () => void;
  stopSystemMonitoring: () => void;
  cooperativeDisplayName: ComputedRef<string>;
  governSymbol: ComputedRef<string>;
  governPrecision: ComputedRef<number>;
  systemSymbol: ComputedRef<string>;
  systemPrecision: ComputedRef<number>;
}

export const useSystemStore = defineStore(namespace, (): ISystemStore => {
  const info = ref<ISystemInfo>({
    system_status: 'active', // Начальное значение
  } as ISystemInfo);
  const backendAvailable = ref<boolean>(true);
  // null — состояние узла ещё не известно. Заглушку по нему не показываем:
  // иначе рабочий стол моргал бы ей на каждой холодной загрузке.
  const syncState = ref<INodeSyncState | null>(null);
  // Локальный сбой связи: у пайщика пропал интернет или недоступен бэкенд.
  // Он не подменяет серверное состояние узла — экран выбирает nodeSyncScreen.
  const connectionFailure = ref<ConnectionFailure | null>(null);

  let monitoringTimeout: ReturnType<typeof setTimeout> | null = null;
  let syncTimeout: ReturnType<typeof setTimeout> | null = null;
  let monitoringActive = false;
  let onlineHandler: (() => void) | null = null;
  let offlineHandler: (() => void) | null = null;
  let syncRequestSeq = 0;
  let currentInterval = BASE_INTERVAL_MS; // Текущий интервал (для backoff)
  let consecutiveErrors = 0; // Счетчик последовательных ошибок

  // Свежие сведения кладутся в ТОТ ЖЕ объект, а не подменяют его. Сто с лишним
  // потребителей берут `const { info } = useSystemStore()` один раз и держат ссылку;
  // при подмене они навсегда оставались со старыми сведениями. Так после установки
  // кооператива без перезагрузки соглашения на подпись не появлялись (статус
  // «install» в старом объекте), а пункт «Онбординг» не пропадал (тестнет, 20.10.2026).
  const applyInfo = (fresh: ISystemInfo) => {
    const target = info.value as unknown as Record<string, unknown>;
    for (const key of Object.keys(target)) {
      if (!(key in (fresh as object))) delete target[key];
    }
    Object.assign(target, fresh);
  };

  // Вызов во время идущего запроса не пропускается: он ждёт его и запрашивает
  // ещё раз — вызвавший после мутации должен получить сведения ПОСЛЕ неё.
  // Раньше такой вызов сразу возвращался, и «Завершить онбординг» мог получить
  // ответ планового опроса, начатого до завершения.
  let inFlight: Promise<void> | null = null;
  let rerunRequested = false;

  const fetchSystemInfoOnce = async () => {
    try {
      applyInfo(await api.loadSystemInfo());
      backendAvailable.value = true;
      triggerRef(info); // Принудительно триггерим реактивность

      // При успехе сбрасываем backoff
      consecutiveErrors = 0;
      currentInterval = BASE_INTERVAL_MS;
    } catch (error) {
      console.warn('Failed to load system info, backend might be unavailable:', error);
      backendAvailable.value = false;
      // Статус системы приходит с сервера и подменять его недоступностью
      // нельзя: молчащий узел — это не объявленные работы. Раньше подмена
      // поднимала вторую заглушку поверх экрана состояния узла, а гвард
      // навигации принимал её за прерванную установку. Недоступность
      // показывает единый экран по состоянию узла.

      // Увеличиваем интервал при ошибках (экспоненциальный backoff)
      consecutiveErrors++;
      currentInterval = Math.min(
        BASE_INTERVAL_MS * Math.pow(BACKOFF_MULTIPLIER, consecutiveErrors),
        MAX_INTERVAL_MS
      );
      console.debug(`Backoff: следующая попытка через ${currentInterval / 1000} секунд`);

      throw error; // Перебрасываем ошибку для обработки выше
    }
  };

  const loadSystemInfo = async (): Promise<void> => {
    if (inFlight) {
      rerunRequested = true;
      return inFlight;
    }
    inFlight = (async () => {
      try {
        do {
          rerunRequested = false;
          await fetchSystemInfoOnce();
        } while (rerunRequested);
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };

  /**
   * Дочитка состояния узла. Основной канал — подписка; запрос нужен на первую
   * отрисовку и как страховка, когда сокет оборван. Сбой запроса не выдумывает
   * состояние узла: диагностика отличает потерю связи у пайщика от
   * недоступности нашего бэкенда, и экран выбирается по её результату.
   */
  const loadNodeSyncState = async () => {
    const seq = ++syncRequestSeq;
    // Пока идёт текущая проверка (в том числе ручной «Проверить снова» и проба
    // /version до 4 с), фоновый таймер на 3 с не должен запускать параллельный
    // опрос и сбивать seq. Следующий тик планируется по завершении в finally.
    if (monitoringActive) stopSyncMonitoring();
    try {
      const state = await api.loadNodeSyncState();
      if (seq !== syncRequestSeq) return;
      syncState.value = state;
      connectionFailure.value = null;
    } catch (error) {
      const outcome = await diagnoseNodeSyncFailure(error, {
        browserOnline: typeof navigator === 'undefined' || navigator.onLine !== false,
        probeSite: () => probeSiteReachable(),
      });
      if (seq !== syncRequestSeq) return;
      if (outcome === 'ignore') {
        console.warn('Опрос состояния узла прерван (таймер), состояние не меняем');
        return;
      }
      console.warn('Не удалось получить состояние синхронизации узла:', error);
      connectionFailure.value = outcome;
    } finally {
      if (monitoringActive && seq === syncRequestSeq) {
        scheduleNextSyncCheck();
      }
    }
  };

  /** Состояние из подписки — живой ответ сервера, сбой связи этим снимается. */
  const applyServerNodeSyncState = (state: INodeSyncState) => {
    syncRequestSeq += 1;
    syncState.value = state;
    connectionFailure.value = null;
    if (monitoringActive) {
      scheduleNextSyncCheck();
    }
  };

  const scheduleNextCheck = () => {
    // КРИТИЧНО: Не запускаем мониторинг на сервере (SSR)
    // В SSR setInterval/setTimeout создают утечки памяти и накапливают запросы
    if (typeof window === 'undefined' || !monitoringActive) {
      return;
    }

    // Гасим только свой таймер: цикл состояния узла идёт своим темпом.
    stopInfoMonitoring();

    // timing: schedule — монитор доступности узла (backendAvailable) с отступом при сбоях; сами сведения о кооперативе живут по ленте
    monitoringTimeout = setTimeout(async () => {
      monitoringTimeout = null;
      try {
        await loadSystemInfo();
      } catch (error) {
        console.warn('Failed to update system info during monitoring:', error);
        // Статус не подменяем — см. loadSystemInfo.
        backendAvailable.value = false;
      }

      // Планируем следующую проверку с учетом возможного backoff
      scheduleNextCheck();
    }, currentInterval);
  };

  /**
   * Отдельный цикл для состояния узла — он идёт своим темпом, а не темпом
   * тяжёлой сводки о системе. Пока рабочий стол закрыт, узел опрашивается
   * часто: это единственный способ заметить, что он вернулся, когда сокет
   * оборван (подписка живёт только при живом бэкенде).
   */
  const scheduleNextSyncCheck = () => {
    if (typeof window === 'undefined' || !monitoringActive) return;

    stopSyncMonitoring();

    const blocked =
      connectionFailure.value !== null ||
      (syncState.value !== null && syncState.value.status !== Zeus.NodeSyncStatus.SYNCED);
    // timing: schedule — состояние синхронизации узла: когда сокет оборван, другого способа заметить возврат узла нет
    syncTimeout = setTimeout(() => {
      syncTimeout = null;
      void loadNodeSyncState();
    }, blocked ? BLOCKED_INTERVAL_MS : BASE_INTERVAL_MS);
  };

  const stopSyncMonitoring = () => {
    if (syncTimeout) {
      clearTimeout(syncTimeout);
      syncTimeout = null;
    }
  };

  const stopInfoMonitoring = () => {
    if (monitoringTimeout) {
      clearTimeout(monitoringTimeout);
      monitoringTimeout = null;
    }
  };

  const startSystemMonitoring = () => {
    // КРИТИЧНО: Не запускаем мониторинг на сервере (SSR)
    // Это предотвращает утечку таймеров и самоDDoS
    if (typeof window === 'undefined') {
      console.debug('startSystemMonitoring: пропускаем на сервере (SSR)');
      return;
    }

    // Останавливаем существующий мониторинг, если он есть
    stopSystemMonitoring();
    monitoringActive = true;

    // Сбрасываем backoff при явном старте мониторинга
    consecutiveErrors = 0;
    currentInterval = BASE_INTERVAL_MS;

    if (typeof window !== 'undefined') {
      if (!onlineHandler) {
        onlineHandler = () => {
          void loadNodeSyncState();
        };
        window.addEventListener('online', onlineHandler);
      }
      if (!offlineHandler) {
        offlineHandler = () => {
          syncRequestSeq += 1;
          connectionFailure.value = 'offline';
          scheduleNextSyncCheck();
        };
        window.addEventListener('offline', offlineHandler);
      }
    }

    // Используем setTimeout вместо setInterval для гибкого управления интервалом
    scheduleNextCheck();
    scheduleNextSyncCheck();
  };

  const stopSystemMonitoring = () => {
    monitoringActive = false;
    stopInfoMonitoring();
    stopSyncMonitoring();
    if (typeof window !== 'undefined') {
      if (onlineHandler) window.removeEventListener('online', onlineHandler);
      if (offlineHandler) window.removeEventListener('offline', offlineHandler);
    }
    onlineHandler = null;
    offlineHandler = null;
  };

  // Человеко-читаемое название кооператива
  const cooperativeDisplayName = computed(() => {
    const vars = info.value?.vars;
    if (vars?.short_abbr && vars?.name) {
      return `${vars.short_abbr} ${vars.name}`;
    }
    return info.value.contacts?.full_name || '';
  });

  // Символ управления (govern)
  const governSymbol = computed(() => info.value.symbols?.root_govern_symbol || '₽');

  // Точность символа управления
  const governPrecision = computed(() => info.value.symbols?.root_govern_precision || 2);

  // Системный символ
  const systemSymbol = computed(() => info.value.symbols?.root_symbol || '₽');

  // Точность системного символа
  const systemPrecision = computed(() => info.value.symbols?.root_precision || 2);

  return {
    info,
    backendAvailable,
    syncState,
    connectionFailure,
    loadSystemInfo,
    loadNodeSyncState,
    applyServerNodeSyncState,
    startSystemMonitoring,
    stopSystemMonitoring,
    cooperativeDisplayName,
    governSymbol,
    governPrecision,
    systemSymbol,
    systemPrecision,
  };
});
