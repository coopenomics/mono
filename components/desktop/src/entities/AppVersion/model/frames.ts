import { defineStore } from 'pinia';
import { ref } from 'vue';
import { UpdateAlert } from 'src/shared/api/alerts';
import { t } from 'src/shared/i18n';

/**
 * Версии рамок приложений каталога на столе (02.12.2026).
 *
 * Рамка приложения грузит сборку по адресу версии. Оркестратор поставил
 * новую версию — загрузчик столов передаёт её этому хранилищу:
 *   - рамка приложения не открыта — адрес подменяется сразу, следующее
 *     открытие грузит новую версию;
 *   - рамка открыта — тот же тост, что у обновления ядра, с текстом
 *     приложения: «Обновить» перезагружает только рамку, страница стола
 *     остаётся на месте. Сам стол рамку не перезагружает — на её странице
 *     могут быть несохранённые данные.
 * Прежнюю версию оркестратор хранит до следующего обновления: открытая рамка
 * старой версии работает, пока пайщик не обновил её.
 */
export interface AppFrameSource {
  version: string | null;
  /** Адрес входного файла сборки; `null` — одностраничный фронт (srcdoc). */
  src: string | null;
  html: string;
  /**
   * Перечни описателя этой версии (05.12.2026): операции ядра и таблицы цепи.
   * Стол выполняет запросы рамки по перечню той версии, которую рамка рисует:
   * перечни меняются вместе с адресом — сразу у закрытой рамки, по «Обновить»
   * у открытой. Прежде перечень оставался у маршрута первой версии, и после
   * обновления «Стола заказов» 0.2.18 → 0.2.20 без перезагрузки стол
   * отказывал рамке в каждом запросе ядра.
   */
  coreOperations?: string[];
  chainTables?: string[];
}

export const useAppFrames = defineStore('appFrames', () => {
  /** Что рисует рамка пакета сейчас. */
  const current = ref<Record<string, AppFrameSource>>({});
  /** Сколько рамок пакета открыто. */
  const open = ref<Record<string, number>>({});
  /** Новая версия открытого приложения, ждёт «Обновить». */
  const pending: Record<string, AppFrameSource> = {};
  const dismissToast: Record<string, () => void> = {};

  function apply(packageId: string): void {
    const next = pending[packageId];
    if (!next) return;
    current.value = { ...current.value, [packageId]: next };
    delete pending[packageId];
    dismissToast[packageId]?.();
    delete dismissToast[packageId];
  }

  /** Загрузчик столов получил версию фронта пакета. */
  function offer(packageId: string, title: string, next: AppFrameSource): void {
    const now = current.value[packageId];
    if (!now || !open.value[packageId]) {
      current.value = { ...current.value, [packageId]: next };
      return;
    }
    if (now.version === next.version || pending[packageId]?.version === next.version) return;
    pending[packageId] = next;
    dismissToast[packageId]?.();
    dismissToast[packageId] = UpdateAlert(() => apply(packageId), undefined, {
      title: t('isolatedApp.update.title', { app: title, version: next.version ?? '' }),
      caption: t('isolatedApp.update.caption'),
      group: `app-update:${packageId}`,
    });
  }

  function opened(packageId: string): void {
    open.value = { ...open.value, [packageId]: (open.value[packageId] ?? 0) + 1 };
  }

  /** Рамку закрыли — ждущая версия встаёт без вопроса: следующее открытие уже новое. */
  function closed(packageId: string): void {
    const count = Math.max(0, (open.value[packageId] ?? 0) - 1);
    open.value = { ...open.value, [packageId]: count };
    if (count === 0) apply(packageId);
  }

  return { current, offer, opened, closed, apply };
});
