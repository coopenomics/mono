import { computed, nextTick, onMounted, watch, ref } from 'vue';
import { useQuasar } from 'quasar';
import { useRoute } from 'vue-router';
import { useWindowSize } from 'vue-window-size';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { t } from 'src/shared/i18n';

export function useDefaultLayoutLogic() {
  const $q = useQuasar();
  const { width } = useWindowSize();
  const route = useRoute();
  const session = useSessionStore();
  const system = useSystemStore();
  const desktop = useDesktopStore();

  // Теперь используем состояние из desktop store
  const leftDrawerOpen = computed({
    get: () => desktop.leftDrawerOpen,
    set: (value: boolean) => desktop.setLeftDrawerOpen(value),
  });

  // Переменная для управления видимостью правого drawer
  const rightDrawerOpen = ref(true);

  const isMobile = computed(() => width.value < 768);
  const isDark = computed(() => $q.dark.isActive);
  const headerClass = computed(() =>
    isDark.value ? 'text-white bg-dark' : 'text-black bg-light',
  );

  const isRegistrationComplete = computed(
    () => session.isRegistrationComplete,
  );

  const loggedIn = computed(
    () => isRegistrationComplete.value && session.isAuth,
  );
  /**
   * Окна приложений: у вошедшего пайщика и у гостя — гостевые страницы
   * приложений (каталог «Стола заказов») открыты без входа (09.12.2026).
   * Пайщику с незавершённой регистрацией окна не показываются, как прежде.
   */
  const framesVisible = computed(() => loggedIn.value || !session.isAuth);
  const showDrawer = computed(
    () => route.params.coopname === system.info.coopname,
  );

  const footerText = computed(() => {
    const info = system.info;
    if (!info.contacts || !info.contacts.full_name)
      return ''

    return t('app.useDefaultLayoutLogic.contactsLine', { fullName: info.contacts?.full_name, inn: info.contacts?.details.inn, ogrn: info.contacts?.details.ogrn, phone: info.contacts?.phone, email: info.contacts?.email });
  });

  onMounted(() => {
    if (isMobile.value || !loggedIn.value) {
      desktop.setLeftDrawerOpen(false);
    }
  });

  watch(loggedIn, (v) => {
    desktop.setLeftDrawerOpen(v);
  });

  // На мобиле закрываем левый дровер при любой смене маршрута, чтобы выбор
  // пункта меню сразу скрывал overlay-дровер — иначе после перехода требуется
  // лишний тап «закрыть». Watch на route надёжнее ручного вызова в onSelect
  // конкретных меню: ловит и программные router.push, и WorkspaceSwitcher,
  // и любые другие источники навигации.
  watch(
    () => route.fullPath,
    () => {
      if (isMobile.value) {
        desktop.setLeftDrawerOpen(false);
      }
    },
  );

  /**
   * Стол выбран в навигаторе (слово владельца 09.12.2026): на телефоне меню
   * нового стола открывается, когда переход на его первую страницу завершён, —
   * иначе пайщик видит первую страницу и не знает, что у стола есть другие.
   * Открытие идёт после закрытия меню сменой адреса (`nextTick`), поэтому
   * обычные переходы меню по-прежнему закрывают. На компьютере меню и так видно.
   */
  const revealMenuAfterSwitch = async (navigation: Promise<unknown>) => {
    await navigation.catch(() => undefined);
    await nextTick();
    if (isMobile.value) desktop.setLeftDrawerOpen(true);
  };

  const toggleLeftDrawer = () => {
    desktop.toggleLeftDrawer();
  };

  const toggleRightDrawer = () => {
    rightDrawerOpen.value = !rightDrawerOpen.value;
  };

  return {
    leftDrawerOpen,
    rightDrawerOpen,
    isMobile,
    loggedIn,
    framesVisible,
    isRegistrationComplete,
    showDrawer,
    headerClass,
    footerText,
    toggleLeftDrawer,
    toggleRightDrawer,
    revealMenuAfterSwitch,
  };
}
