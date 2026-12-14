// processes/watch-desktop-health/index.ts
import { watch, computed } from 'vue';
import { useRouter } from 'vue-router';
import { QSpinnerGears, useQuasar } from 'quasar';
import { useSystemStore } from 'src/entities/System/model';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { Zeus } from '@coopenomics/sdk';
import { t } from 'src/shared/i18n';

/** Мастер установки не должен перекрываться заглушкой техобслуживания. */
function isOnInstallPage(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.hash || window.location.pathname;
  return path.includes('/install');
}

/** maintenance без сохранённых vars — прерванная установка, а не плановое обслуживание. */
function isIncompleteInstallMaintenance(systemStatus: string, hasSavedVars: boolean): boolean {
  return systemStatus === Zeus.SystemStatus.maintenance && !hasSavedVars;
}

/**
 * Техобслуживание закрывает рабочий стол лоадером. Отставание узла от цепи —
 * отдельное состояние со своим экраном (`NodeSyncOverlay`): там нужен ход
 * догона, а не бесконечный спиннер.
 */
export function useDesktopHealthWatcherProcess() {
  const $q = useQuasar();
  const router = useRouter();
  const systemStore = useSystemStore();
  const desktopStore = useDesktopStore();

  // Создаем computed для лучшей реактивности
  const systemStatus = computed(() => systemStore.info.system_status);
  const hasSavedVars = computed(() => Boolean(systemStore.info.vars?.name));
  let wasBlockedByMaintenance = false;

  const enableLoading = () => {
    $q.loading.show({
      spinner: QSpinnerGears,
      message: t('watchDesktopHealth.watchDesktopHealth.maintenanceMessage'),
      spinnerSize: 50,
    });
  };

  const disableLoading = () => {
    $q.loading.hide();
  };

  /**
   * После выхода из техобслуживания догружаем столы и маршруты установленных
   * приложений (во время 502 remote-loader мог вернуть null), и если экран
   * застрял на NotFound — повторяем переход на текущий адрес.
   */
  const recoverAfterMaintenance = async () => {
    try {
      if (!desktopStore.currentDesktop) {
        await desktopStore.loadDesktop();
      }
      await runRemotePass(router);
      const current = router.currentRoute.value;
      if (current.name === 'NotFound') {
        const resolved = router.resolve(current.fullPath);
        if (resolved.name && resolved.name !== 'NotFound') {
          await router.replace(current.fullPath);
        }
      }
    } catch (error) {
      console.warn('[watch-desktop-health] не удалось восстановить маршруты после техобслуживания:', error);
    }
  };

  const check = () => {
    const blockedByMaintenance =
      systemStatus.value === Zeus.SystemStatus.maintenance &&
      !isIncompleteInstallMaintenance(systemStatus.value, hasSavedVars.value) &&
      !isOnInstallPage();

    if (blockedByMaintenance) {
      wasBlockedByMaintenance = true;
      enableLoading();
    } else {
      disableLoading();
      if (wasBlockedByMaintenance) {
        wasBlockedByMaintenance = false;
        void recoverAfterMaintenance();
      }
    }
  };

  // Первоначальная проверка
  check();

  // Выход из обслуживания снимает заглушку и догружает маршруты приложений,
  // которые не смогли зарегистрироваться, пока узел отдавал 502.
  watch(
    systemStatus,
    () => {
      check();
    },
    {
      flush: 'sync', // Синхронное срабатывание для немедленной реакции
    },
  );
}
