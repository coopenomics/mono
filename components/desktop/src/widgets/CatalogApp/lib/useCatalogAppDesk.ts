import { computed, type Ref } from 'vue';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, isLiveSubscription } from 'src/entities/CatalogApp';
import type { IDesktopConfig } from 'src/widgets/ExtensionDesktopsList';

/**
 * Стол приложения каталога на рабочем столе и ход его установки — одним
 * расчётом для страницы, действий и карточки хода установки.
 *
 * - `deskReady` — стол пакета в меню: установка завершена;
 * - `installing` — подписка действует, приложение включено, стола в меню ещё
 *   нет: страница показывает ход установки вместо фактов подписки и прав;
 * - `packageDesktops` — столы пакета для блока «Рабочие столы».
 */
export function useCatalogAppDesk(app: Ref<CatalogApp | undefined>) {
  const desktop = useDesktopStore();
  const workspaces = computed(() =>
    (desktop.currentDesktop?.workspaces ?? []).filter(
      (w) => !!app.value && (w as { extension_name?: string }).extension_name === app.value.packageId,
    ),
  );
  const deskReady = computed(() => !!app.value?.installed && workspaces.value.length > 0);
  const installing = computed(
    () => !!app.value && isLiveSubscription(app.value.subscription) && app.value.enabled && !deskReady.value,
  );
  const packageDesktops = computed<IDesktopConfig[]>(() =>
    workspaces.value.map(
      (w) => ({ name: w.name, title: w.title, icon: (w as { icon?: string }).icon ?? 'extension' }) as IDesktopConfig,
    ),
  );
  return { deskReady, installing, packageDesktops };
}
