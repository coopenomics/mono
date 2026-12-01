import { computed, onMounted, watch } from 'vue';
import { type CatalogApp, useCatalogAppStore } from 'src/entities/CatalogApp';
import { APPS_CATALOG_LIVE, useLiveReload } from 'src/shared/lib/realtime';

/**
 * «О пакете» из каталога — один загрузчик для страницы приложения и экрана
 * подписки (487-42): страница, шаги после установки, издатель (сокращённое
 * наименование кооператива) и действующая версия. Каталог не ответил — экран
 * остаётся с данными строки витрины, без отказа.
 */
export function useCatalogAppAbout(app: () => CatalogApp) {
  const store = useCatalogAppStore();
  const about = computed(() => store.aboutOf(app().packageId));

  async function load(): Promise<void> {
    try {
      await store.loadAbout(app().packageId);
    } catch (error) {
      // Экран остаётся с данными витрины; причина — в консоли (журнал стола),
      // иначе отказ не виден никому.
      // i18n-ignore: диагностика страницы приложения, пишется в консоль
      console.warn('[catalog-app] о приложении не загружено:', error);
    }
  }

  // Живое обновление по ленте узла: пакеты каталога изменились — новая версия
  // могла принести другие тексты и другое имя издателя.
  useLiveReload([APPS_CATALOG_LIVE.packages], load);
  onMounted(load);
  watch(() => [app().packageId, app().lastActiveVersion], load);

  return { about };
}
