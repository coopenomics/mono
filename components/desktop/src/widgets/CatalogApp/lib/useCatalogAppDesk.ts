import { computed, type Ref } from 'vue';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, isLiveSubscription } from 'src/entities/CatalogApp';
import type { IDesktopConfig } from 'src/widgets/ExtensionDesktopsList';
import { remoteLoadFailures } from 'src/processes/init-installed-extensions/remote-loader';

/**
 * Стол приложения каталога на рабочем столе и ход его установки — одним
 * расчётом для страницы, действий и карточки хода установки.
 *
 * - `deskReady` — установка завершена: стол пакета в меню, а у приложения
 *   без своего стола (`hasDesk` нет) — как только узел получил приложение
 *   (487-48): иначе ход установки ждал стол, которого не будет;
 * - `installing` — подписка действует, приложение включено, стола в меню ещё
 *   нет: страница показывает ход установки вместо фактов подписки и прав;
 * - `orchestratorSilent` — оркестратор приложений узла не ответил: состояние
 *   установки неизвестно, хода установки нет — страница пишет «Оркестратор
 *   приложений не отвечает» (487-42, 01.12.2026: иначе показывалась
 *   установка, которой не было);
 * - `packageDesktops` — столы пакета для блока «Рабочие столы».
 */
export function useCatalogAppDesk(app: Ref<CatalogApp | undefined>) {
  const desktop = useDesktopStore();
  const workspaces = computed(() =>
    (desktop.currentDesktop?.workspaces ?? []).filter(
      (w) => !!app.value && (w as { extension_name?: string }).extension_name === app.value.packageId,
    ),
  );
  const deskReady = computed(
    () => !!app.value?.installed && (!app.value.hasDesk || workspaces.value.length > 0),
  );
  const orchestratorSilent = computed(
    () =>
      !!app.value &&
      app.value.appsOrchestratorOnline === false &&
      isLiveSubscription(app.value.subscription) &&
      app.value.enabled,
  );
  /** Стол не подключил фронт пакета — причина из загрузчика фронтов. */
  const deskFailure = computed(() => (app.value ? (remoteLoadFailures.get(app.value.packageId) ?? null) : null));
  const installing = computed(
    () =>
      !!app.value &&
      isLiveSubscription(app.value.subscription) &&
      app.value.enabled &&
      !deskReady.value &&
      !orchestratorSilent.value &&
      !deskFailure.value,
  );
  const packageDesktops = computed<IDesktopConfig[]>(() =>
    workspaces.value.map(
      (w) => ({ name: w.name, title: w.title, icon: (w as { icon?: string }).icon ?? 'extension' }) as IDesktopConfig,
    ),
  );
  return { deskReady, deskFailure, installing, orchestratorSilent, packageDesktops };
}
