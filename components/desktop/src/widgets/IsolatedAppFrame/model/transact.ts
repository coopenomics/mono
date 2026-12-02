/**
 * Команда моста `transact` — операция с аккаунта пайщика по запросу
 * приложения (решение владельца 02.12.2026, «Робот совета»).
 *
 * Рамка присылает действия цепи. Стол передаёт их ядру: ядро сверяет каждое
 * с перечнем разрешённых и отвечает строками «с чем пайщик соглашается» —
 * человеческим языком, без имён контрактов. Стол показывает эти строки в
 * своём окне и подписывает действия ключом пайщика только после
 * подтверждения. Ключ рамку не покидает; закрытое окно — отказ пайщика.
 */
import { ref } from 'vue';
import axios from 'axios';
import { env } from 'src/shared/config';
import { resolveAccessToken } from 'src/shared/api/access-token';
import { useGlobalStore } from 'src/shared/store';
import { t } from 'src/shared/i18n';
import { packageCoords } from './bridge';

/** Ответ рамке: номер транзакции в цепи. */
export interface FrameTransactResult {
  transaction_id: string;
}

interface Pending {
  actions: unknown[];
  resolve: (value: FrameTransactResult) => void;
  reject: (reason: Error) => void;
}

/** Текст отказа ядра либо запасной. */
function refusalText(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { message?: unknown } } }).response?.data;
  return typeof data?.message === 'string' && data.message.length > 0 ? data.message : fallback;
}

export function useFrameTransact(packageId: () => string, appTitle: () => string) {
  const globalStore = useGlobalStore();
  /** Окно подписи открыто. */
  const open = ref(false);
  /** Строки «с чем вы соглашаетесь» от ядра. */
  const lines = ref<string[]>([]);
  const busy = ref(false);
  const error = ref('');
  let pending: Pending | null = null;

  /** Окно закрыто без подписи — приложение получает отказ пайщика. */
  function reject() {
    if (!pending) return;
    const refused = pending;
    pending = null;
    lines.value = [];
    refused.reject(new Error(t('isolatedApp.transact.rejected')));
  }

  /** Проверка у ядра и окно подписи; промис разрешается после подписи пайщиком. */
  async function request(params: Record<string, unknown>): Promise<FrameTransactResult> {
    const memberToken = await resolveAccessToken();
    const coords = packageCoords(packageId());
    if (!coords || !memberToken) throw new Error(t('isolatedApp.error.noSession'));
    const actions = params.actions as unknown[];
    let summary: { lines: string[] };
    try {
      const res = await axios.post<{ lines: string[] }>(
        `${env.BACKEND_URL}/v1/apps-catalog/app-transact/${encodeURIComponent(coords.scope)}/${encodeURIComponent(coords.name)}`,
        { actions, app: appTitle() },
        { headers: { Authorization: `Bearer ${memberToken}` } },
      );
      summary = res.data;
    } catch (e) {
      // Отказ ядра пайщику не показывается: окна ещё нет, рамка получает
      // причину и сообщает её сама.
      throw new Error(refusalText(e, t('isolatedApp.transact.refused')));
    }
    // Одно окно подписи за раз: новый запрос отклоняет прежний.
    reject();
    lines.value = summary.lines;
    error.value = '';
    open.value = true;
    return new Promise((resolve, rejectPromise) => {
      pending = { actions, resolve, reject: rejectPromise };
    });
  }

  /** Пайщик подтвердил: стол подписывает его ключом и отправляет в цепь. */
  async function confirm() {
    if (!pending) return;
    busy.value = true;
    error.value = '';
    try {
      const result = await globalStore.transact(pending.actions);
      const response = result as { response?: { transaction_id?: unknown }; resolved?: { transaction?: { id?: unknown } } } | undefined;
      const done = pending;
      pending = null;
      open.value = false;
      done.resolve({ transaction_id: String(response?.response?.transaction_id ?? response?.resolved?.transaction?.id ?? '') });
    } catch (e) {
      error.value = e instanceof Error ? e.message : t('isolatedApp.transact.failed');
    } finally {
      busy.value = false;
    }
  }

  return { open, lines, busy, error, request, confirm, reject };
}
