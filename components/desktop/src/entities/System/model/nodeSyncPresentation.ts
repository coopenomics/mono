import { Zeus } from '@coopenomics/sdk';
import type { INodeSyncState } from '../types';
import type { ConnectionFailure } from './nodeSyncFailure';

/** Какой экран показать поверх рабочего стола. */
export type NodeSyncScreen = 'offline' | 'maintenance' | 'sync';

/** Страницы, на которых чинят сам узел: заглушка их не перекрывает. */
export function isNodeSyncServicePage(path: string): boolean {
  return path.includes('/install') || path.includes('/_dev');
}

/**
 * Экран по состоянию узла и результату диагностики связи.
 *
 * Личный сбой доступа в сеть важнее любого состояния узла: пока запрос не
 * доходит, серверное состояние устарело, и человеку нужно проверить интернет.
 * Ошибка самого сервера или его ответ `DISCONNECTED` — наша сторона, это
 * техническое обслуживание. Догон цепи — отдельный экран с ходом.
 */
export function nodeSyncScreen(
  state: Pick<INodeSyncState, 'status'> | null,
  failure: ConnectionFailure | null,
  path: string,
): NodeSyncScreen | null {
  if (isNodeSyncServicePage(path)) return null;
  if (failure === 'offline') return 'offline';
  if (failure === 'server-unavailable') return 'maintenance';
  if (!state) return null;
  if (state.status === Zeus.NodeSyncStatus.LAGGING) return 'sync';
  if (state.status === Zeus.NodeSyncStatus.DISCONNECTED) return 'maintenance';
  return null;
}
