import { defineStore } from 'pinia';
import { computed, defineComponent, h, markRaw, ref, watch } from 'vue';
import { LocalStorage } from 'quasar';
import { RouteRecordRaw, RouterView, type RouteMeta, type Router } from 'vue-router';
import type {
  IBackNavigationButton,
  IDesktop,
  IDesktopWithNavigation,
} from './types';
import { api } from '../api';
import { client } from 'src/shared/api/client';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import * as Sentry from '@sentry/vue';
import { FailAlert } from 'src/shared/api/alerts';
import { t } from 'src/shared/i18n';
import { workspaceHasMenuPage } from './workspace-visibility';

interface WorkspaceMenuItem {
  workspaceName: string;
  title: string;
  icon: string;
  extensionName: string;
  extensionTitle: string;
  mainRoute: RouteRecordRaw | null;
  meta: RouteMeta;
}

const namespace = 'desktops';
const STORAGE_KEY_WORKSPACE = 'monocoop-active-workspace';

// Вспомогательные функции для безопасного доступа к localStorage (SSR-safe)
function safeLocalStorageGetItem(key: string): string | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn('Failed to read from localStorage:', error);
    return null;
  }
}

function safeLocalStorageSetItem(key: string, value: string): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn('Failed to write to localStorage:', error);
  }
}

/** Ключ LocalStorage: пайщик открывал меню стола на телефоне. */
const MENU_HINT_SEEN_KEY = 'desk:menu-hint-seen';
/** Ширина, ниже которой меню стола спрятано (как у раскладки стола). */
const MOBILE_WIDTH = 768;

function readMenuHintSeen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return LocalStorage.getItem(MENU_HINT_SEEN_KEY) === true;
  } catch {
    return false;
  }
}

function saveMenuHintSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    LocalStorage.set(MENU_HINT_SEEN_KEY, true);
  } catch {
    // localStorage недоступен в приватном режиме
  }
}

export const useDesktopStore = defineStore(namespace, () => {
  // Захватываем соседние сторы синхронно при создании стора в рамках текущей Pinia:
  // вызовы `useSessionStore()` / `useSystemStore()` внутри async-методов после `await`
  // на SSR могли читать глобальную activePinia другого параллельного запроса.
  const systemStore = useSystemStore();
  const sessionStore = useSessionStore();
  const currentDesktop = ref<IDesktopWithNavigation>();
  const isWorkspaceChanging = ref<boolean>(false);
  const leftDrawerOpen = ref<boolean>(true);
  /**
   * Пайщик на телефоне уже открывал меню стола: кружок на кнопке меню в шапке
   * больше не горит (слово владельца 09.12.2026). На узком экране меню
   * спрятано, и без подсказки новый пайщик не знает, что у стола есть страницы.
   *
   * Приватный ref + computed наружу: Pinia не сериализует computed в
   * __INITIAL_STATE__ при SSR и не перезаписывает значение из localStorage
   * обратно в false при гидрации в браузере.
   */
  const _menuHintSeen = ref<boolean>(readMenuHintSeen());
  const menuHintSeen = computed(() => _menuHintSeen.value);
  function markMenuHintSeen(): void {
    if (_menuHintSeen.value) return;
    _menuHintSeen.value = true;
    saveMenuHintSeen();
  }
  watch(leftDrawerOpen, (open) => {
    if (!open || _menuHintSeen.value || typeof window === 'undefined' || window.innerWidth >= MOBILE_WIDTH) return;
    markMenuHintSeen();
  });
  // Транзиентное переопределение заголовка шапки: detail-страница задаёт
  // динамическое имя (например название собрания), затем очищает при уходе.
  // Имеет приоритет над route.meta.title. Не персистентно.
  const pageTitleOverride = ref<string | null>(null);

  // Для кого загружен стол ('' — гостем). Гранты считает бэкенд по JWT, так что
  // стол, загруженный до восстановления сессии, для пайщика недействителен —
  // навигационный гард сверяет это поле с session.username и перезагружает.
  const loadedForUsername = ref<string | undefined>();

  /**
   * Стол, собранный серверным рендером по cookie сессии: он уже рассчитан для
   * пайщика, поэтому помечается его именем сразу. Маршруты к столам привяжет
   * инициализация расширений, как и при обычной загрузке.
   */
  function applyServerDesktop(desktop: IDesktopWithNavigation, username: string): void {
    currentDesktop.value = { ...desktop, backNavigationButton: desktop.backNavigationButton ?? null };
    loadedForUsername.value = username;
    isWorkspaceChanging.value = false;
  }

  async function loadDesktop(): Promise<void> {
    const requester = sessionStore.username || '';
    // Стол помечается именем пайщика только когда запрос уходит с подтверждённым
    // ключом. Бэкенд на негодный ключ отвечает не отказом, а столом для гостя;
    // записанный как «загружен для пайщика», такой стол больше не перезапрашивался,
    // и гвард видел «права известны, прав нет» → «Недостаточно прав доступа».
    // Если ключ нельзя обновить (сеть), `ensureAccessToken` бросает до запроса —
    // прежний стол остаётся на месте.
    const authenticated = requester ? await client.ensureAccessToken() : false;
    const newDesktop = await api.getDesktop();
    loadedForUsername.value = authenticated ? requester : '';

    // Если уже есть расширения, мерджим маршруты
    if (currentDesktop.value && currentDesktop.value.workspaces) {
      newDesktop.workspaces.forEach((newWs) => {
        const oldWs = currentDesktop.value?.workspaces.find(
          (ws) => ws.name === newWs.name,
        );
        if (oldWs && (oldWs as any).routes) {
          (newWs as any).routes = (oldWs as any).routes;
        }
        // Стартовую страницу стола называет расширение при установке (setRoutes).
        // Без переноса перезагруженный стол её терял: вход на стол считался
        // «без допуска» и вёл на шлюз подключения, хотя стартовая страница
        // открыта (каталог курсов на столе ученика). Значение с сервера главнее.
        if (oldWs && (oldWs as any).defaultRoute && !(newWs as any).defaultRoute) {
          (newWs as any).defaultRoute = (oldWs as any).defaultRoute;
        }
      });
    }

    // Добавляем поле backNavigationButton если оно отсутствует
    currentDesktop.value = {
      ...newDesktop,
      backNavigationButton: currentDesktop.value?.backNavigationButton || null,
    };
    // Столы приложений из каталога сервер не знает — возвращаем их на место.
    mergeRemoteWorkspaces();

    // Сбрасываем состояние загрузки после загрузки рабочего стола
    isWorkspaceChanging.value = false;
  }


  /**
   * Маршруты стола из `install.ts` расширения — и его стартовая страница.
   *
   * Стартовую страницу стол объявляет там же, где свои маршруты: сервер о
   * страницах расширения не знает и своей не присылает. Без неё выбор страницы
   * считал, что допуска в стол нет, и вёл на шлюз подключения — даже там, где
   * стартовая страница открыта всем (каталог курсов на столе ученика). Значение
   * с сервера, если оно есть, остаётся главным.
   */
  function setRoutes(workspaceName: string, routes: RouteRecordRaw[], defaultRoute?: string): void {
    if (!currentDesktop.value) {
      console.warn('🏠 [DesktopStore] Cannot set routes: no current desktop');
      return;
    }

    const ws = currentDesktop.value.workspaces.find(
      (w) => w.name === workspaceName,
    );

    // Стола нет среди отданных бэкендом — расширение в кооперативе не
    // установлено. Это штатно: кабинет грузит все расширения сборки.
    if (ws) {
      (ws as any).routes = routes;
      if (defaultRoute && !(ws as any).defaultRoute) {
        (ws as any).defaultRoute = defaultRoute;
      }
    }
  }

  const workspaceMenus = computed<WorkspaceMenuItem[]>(() => {
    if (!currentDesktop.value) return [];

    return currentDesktop.value.workspaces.map((ws) => {
      const routes: RouteRecordRaw[] = (ws as any).routes || [];
      const meta: RouteMeta =
        routes.length > 0 && routes[0].meta
          ? (routes[0].meta as RouteMeta)
          : { title: ws.title, icon: '' };

      // Приоритет иконки: 1) из workspace (с бэкенда), 2) из meta маршрута
      const icon = (ws as any).icon || meta.icon || 'fa-solid fa-desktop';

      return {
        workspaceName: ws.name,
        title: ws.title,
        icon,
        extensionName: (ws as any).extension_name || 'unknown',
        extensionTitle: (ws as any).extension_title || '',
        mainRoute: routes.length > 0 ? routes[0] : null,
        meta,
      };
    });
  });

  // ─────────────────── Канон авторизации столов (grants) ───────────────────
  // Единый источник «кто что видит» — backend: getDesktop кладёт в каждый
  // workspace массив `grants` — права текущего пользователя из таблиц прав.
  // Фронт лишь сверяет требование маршрута `meta.requires` с этим набором
  // (plain includes) — без собственной policy и без ролей.
  // Подробности и схема — components/context/notes/EXTENSIONS_SCHEMA_SYSTEM.md.

  function workspaceGrants(workspaceName: string): string[] | undefined {
    const ws = currentDesktop.value?.workspaces.find((w) => w.name === workspaceName);
    const grants = (ws as any)?.grants;
    return grants ?? undefined;
  }

  // Права пайщика по всем столам разом. По ним сверяется страница, которая
  // не входит ни в один стол сервера (страницы расходов, общие маршруты).
  function allGrants(): string[] {
    const all = (currentDesktop.value?.workspaces ?? []).flatMap((w) => ((w as any).grants as string[] | null) ?? []);
    return [...new Set(all)];
  }

  // Набор прав, по которому сверяется страница стола `workspaceName`.
  function grantsFor(workspaceName: string | undefined): string[] {
    return (workspaceName ? workspaceGrants(workspaceName) : undefined) ?? allGrants();
  }

  /**
   * Выдано ли пайщику конкретное право в столе расширения.
   *
   * В отличие от `isPageVisible` / `hasRouteAccess` (сверяют `meta.requires`
   * маршрута) — для фоновых запросов глобальных виджетов, не привязанных к
   * маршруту: оверлей висит поверх всего ЛК и обязан спрашивать бэкенд только
   * о том, на что у пайщика есть права, иначе резолвер отвечает 403 на каждой
   * дочитке (инцидент 2026-08-06: гейт «подпись на месте» раз в минуту просил
   * акты поставщика у пайщика без допуска в реестре).
   *
   * Стол ещё не загружен или не грант-управляемый → `false`: фоновому опросу
   * лучше промолчать и повториться на следующей дочитке, чем ловить 403.
   */
  function hasGrant(workspaceName: string, grant: string): boolean {
    return workspaceGrants(workspaceName)?.includes(grant) ?? false;
  }

  // Видна ли страница (пункт меню / доступ к маршруту) внутри стола.
  function isPageVisible(meta: RouteMeta | undefined, workspaceName: string): boolean {
    // Страница объявляет требование `requires` и видна, только если право
    // выдано бэкендом. Страница без `requires` скрыта (иначе пустой набор
    // прав открыл бы её всем).
    // Гостевая страница (`meta.guest`) открыта без входа: прав у гостя нет.
    if (isGuestPage(meta)) return true;
    const requires = (meta as any)?.requires as string | undefined;
    return requires ? grantsFor(workspaceName).includes(requires) : false;
  }

  /** Гостевая страница для гостя: приложение или ядро объявили её открытой без входа. */
  function isGuestPage(meta: RouteMeta | undefined): boolean {
    return Boolean((meta as { guest?: boolean } | undefined)?.guest) && !sessionStore.isAuth;
  }

  // Виден ли стол в переключателе: есть хотя бы один пункт меню, доступный по правам.
  function isWorkspaceVisible(menuItem: WorkspaceMenuItem): boolean {
    const children = (menuItem.mainRoute?.children ?? []) as RouteRecordRaw[];
    return workspaceHasMenuPage(children, (meta) => isPageVisible(meta, menuItem.workspaceName));
  }

  /**
   * Имя стола, которому принадлежит маршрут: среди `matched`-имён ищем то,
   * что объявлено столом на бэкенде (родительский маршрут стола назван так же,
   * как workspace). Общий хелпер для гарда — и проверки доступа, и поиска шлюза.
   */
  function workspaceNameFromRoute(
    matchedRouteNames: Array<string | symbol | null | undefined>,
  ): string | undefined {
    const wsNames = new Set(
      (currentDesktop.value?.workspaces ?? []).map((w) => w.name),
    );
    return matchedRouteNames
      .filter((n): n is string | symbol => n != null)
      .map(String)
      .find((n) => wsNames.has(n));
  }

  /**
   * Страница-шлюз стола, доступная пайщику сейчас (`meta.gate` + выданное
   * `requires`), либо `null`.
   *
   * Нужна навигационному гарду: пайщик без допуска в стол просит рабочую
   * страницу (из меню, по ссылке, из истории браузера) — вести его на глухое
   * «Недостаточно прав доступа» неверно, потому что допуск он получает сам,
   * на шлюзе. Инцидент 2026-08-11: заказчик подписал оферту ЦПП ещё при
   * регистрации, но пункт выдачи не выбирал, поэтому `Order:create` не выдан;
   * заход на каталог давал отказ вместо страницы подключения к Столу заказов.
   *
   * Ищем именно по `meta.gate`, а не «первую доступную страницу»: порядок
   * маршрутов в install.ts — деталь оформления, и рабочая страница, случайно
   * оказавшаяся первой, увела бы пайщика мимо шлюза.
   */
  function gateRouteFor(workspaceName: string): { name: string } | null {
    const ws = workspaceMenus.value.find((m) => m.workspaceName === workspaceName);
    const children = (ws?.mainRoute?.children ?? []) as RouteRecordRaw[];
    const gate = children.find(
      (c) =>
        (c.meta as RouteMeta | undefined)?.gate === true &&
        isPageVisible(c.meta as RouteMeta, workspaceName),
    );
    return gate?.name ? { name: String(gate.name) } : null;
  }

  // Доступ к маршруту для навигационного гарда. Глушит только при явном
  // невыполненном `requires`; нет требования → пускаем (настоящий
  // enforcement — на резолверах бэкенда).
  function hasRouteAccess(
    matchedRouteNames: Array<string | symbol | null | undefined>,
    meta: RouteMeta | undefined,
  ): boolean {
    if (isGuestPage(meta)) return true;
    const requires = (meta as any)?.requires as string | undefined;
    if (!requires) return true;
    return grantsFor(workspaceNameFromRoute(matchedRouteNames)).includes(requires);
  }

  // Храним название активного workspace
  const activeWorkspaceName = ref<string | null>(null);

  function selectWorkspace(name: string) {
    isWorkspaceChanging.value = true;
    activeWorkspaceName.value = name;
    // Сохраняем выбранный рабочий стол в localStorage (SSR-safe)
    safeLocalStorageSetItem(STORAGE_KEY_WORKSPACE, name);
  }

  /**
   * Синхронизирует активный рабочий стол с ТЕКУЩИМ маршрутом.
   *
   * Находит workspace, которому принадлежит маршрут — по имени родительского
   * маршрута стола (`mainRoute.name`), присутствующему в цепочке `to.matched`, —
   * и делает его активным. БЕЗ навигации и БЕЗ спиннера (isWorkspaceChanging
   * не трогаем): мы уже находимся на этом маршруте, надо лишь поправить состояние.
   *
   * Зачем: `activeWorkspaceName` иначе ставится только кликом по плитке стола,
   * редиректом с `index` и из localStorage. При прямом заходе по URL или при
   * переходе кнопкой со стола А на маршрут стола Б активный стол оставался
   * прежним — в шапке и левом меню «висел» не тот стол. Маппинг идёт по
   * `mainRoute.name → workspaceName`, поэтому не зависит от совпадения имени
   * workspace с именем маршрута. Если маршрут не принадлежит ни одному столу
   * (глобальные /auth/*, и т.п.) — ничего не меняем.
   *
   * @returns true, если активный стол был определён по маршруту.
   */
  function syncActiveWorkspaceFromRoute(
    matchedRouteNames: Array<string | symbol | null | undefined>,
  ): boolean {
    if (!currentDesktop.value) return false;
    const names = new Set(
      matchedRouteNames.filter((n): n is string | symbol => n != null).map(String),
    );
    const owner = workspaceMenus.value.find(
      (menu) => menu.mainRoute?.name != null && names.has(String(menu.mainRoute.name)),
    );
    if (!owner) return false;
    if (activeWorkspaceName.value !== owner.workspaceName) {
      activeWorkspaceName.value = owner.workspaceName;
      safeLocalStorageSetItem(STORAGE_KEY_WORKSPACE, owner.workspaceName);
    }
    return true;
  }

  // Функция для определения и выбора дефолтного рабочего стола
  function selectDefaultWorkspace(ignoreSaved = false) {
    // Сбрасываем состояние загрузки на случай если оно было установлено
    isWorkspaceChanging.value = false;

    // Проверяем, был ли ранее сохранен рабочий стол (SSR-safe)
    // Но игнорируем сохраненный выбор если передан флаг ignoreSaved (например, после логина)
    if (!ignoreSaved) {
      const savedWorkspace = safeLocalStorageGetItem(STORAGE_KEY_WORKSPACE);

      if (
        savedWorkspace &&
        currentDesktop.value?.workspaces.some((ws) => ws.name === savedWorkspace)
      ) {
        // Устанавливаем сохраненный рабочий стол без включения состояния загрузки (это инициализация)
        activeWorkspaceName.value = savedWorkspace;
        return;
      }
    }

    // Получаем настройки системы
    const session = sessionStore;

    let defaultWorkspace = 'participant'; // дефолтное значение

    // При первом входе председателя без сохранённого выбора отправляем на стол председателя
    if (session.isChairman) {
      const hasChairmanWorkspace = currentDesktop.value?.workspaces.some((ws) => ws.name === 'chairman');
      if (hasChairmanWorkspace) {
        activeWorkspaceName.value = 'chairman';
        safeLocalStorageSetItem(STORAGE_KEY_WORKSPACE, 'chairman');
        return;
      }
    }

    // Authorized-рабочий стол выбираем только если пайщик принят советом
    // (status='active'). На промежуточных статусах юзер с WIF, но без участия —
    // должен видеть публичную главную, не дашборд (см. SessionStore.isFullyActive).
    if (session.isFullyActive) {
      defaultWorkspace = systemStore.info?.settings?.authorized_default_workspace || 'participant';
    } else {
      defaultWorkspace = systemStore.info?.settings?.non_authorized_default_workspace || 'participant';
    }

    // Проверяем, что выбранный рабочий стол доступен
    const isWorkspaceAvailable = currentDesktop.value?.workspaces.some((ws) => ws.name === defaultWorkspace);

    if (isWorkspaceAvailable) {
      activeWorkspaceName.value = defaultWorkspace;
      safeLocalStorageSetItem(STORAGE_KEY_WORKSPACE, defaultWorkspace);
    } else {
      // Если настроенный рабочий стол недоступен, используем participant
      activeWorkspaceName.value = 'participant';
      safeLocalStorageSetItem(STORAGE_KEY_WORKSPACE, 'participant');
    }
  }

  const activeSecondLevelRoutes = computed((): RouteRecordRaw[] => {
    if (!activeWorkspaceName.value) {
      return [];
    }

    const ws = workspaceMenus.value.find(
      (menu) => menu.workspaceName === activeWorkspaceName.value,
    );

    const routes = ws && ws.mainRoute && ws.mainRoute.children
      ? (ws.mainRoute.children as RouteRecordRaw[])
      : [];

    return routes;
  });

  function registerWorkspaceMenus(router: Router): void {
    const baseRoute = router.getRoutes().find((r) => r.name === 'base');
    if (baseRoute) {
      workspaceMenus.value.forEach((menu) => {
        if (menu.mainRoute) {
          router.addRoute('base', menu.mainRoute as RouteRecordRaw);
        }
      });
    }
  }

  // Новый метод: удаляет workspace (расширение) из currentDesktop.workspaces по имени
  function removeWorkspace(workspaceName: string): void {
    if (currentDesktop.value && currentDesktop.value.workspaces) {
      currentDesktop.value.workspaces = currentDesktop.value.workspaces.filter(
        (ws) => ws.name !== workspaceName,
      );
    }
  }

  // ─────────────── Столы приложений из каталога (26.10.2026) ───────────────
  // Сервер отдаёт столы только встроенных расширений: о столах пакета каталога
  // знает лишь его install.js, который выполняет рабочий стол. Поэтому такие
  // столы регистрирует сам стол, помнит их отдельно и возвращает на место после
  // каждой перезагрузки списка столов с сервера. Прав у пакета нет — его
  // страницы открыты всем вошедшим пайщикам узла под служебным правом.
  const REMOTE_GRANT = 'App:use';
  const remoteWorkspaces = ref<Record<string, IDesktop['workspaces'][number]>>({});

  /** Проходной компонент маршрута-родителя стола пакета: только вложенный router-view. */
  const RemoteWorkspaceShell = defineComponent({
    name: 'RemoteWorkspaceShell',
    render: () => h(RouterView),
  });

  /**
   * Маршруты стола пакета в каноне платформы: один маршрут-родитель, названный
   * именем стола, с дочерними страницами. По родителю меню решает, виден ли
   * стол (isWorkspaceVisible смотрит на children), и куда вести при входе.
   * install.js пакета волен вернуть плоский список страниц — так у demoapp —
   * и без обёртки стол ставился, но в меню не появлялся (26.10.2026).
   * Страница без права скрыта всегда; у пакета своих прав нет — ставим служебное.
   */
  function canonicalRemoteRoutes(entry: {
    name: string;
    title: string;
    icon?: string | null;
    defaultRoute?: string;
    routes: RouteRecordRaw[];
  }): RouteRecordRaw[] {
    // Расширенный RouteMeta проекта объявляет поля без undefined (exactOptionalPropertyTypes),
    // а spread даёт `string | undefined` — поэтому результат приводится явно.
    const withGrant = (r: RouteRecordRaw): RouteRecordRaw => ({
      ...r,
      meta: { requires: REMOTE_GRANT, ...(r.meta ?? {}) } as RouteMeta,
      children: (r.children ?? []).map(withGrant),
    });
    const first = entry.routes[0];
    const alreadyCanonical =
      entry.routes.length === 1 && first?.name === entry.name && (first.children?.length ?? 0) > 0;
    if (alreadyCanonical) return entry.routes.map(withGrant);
    const children = entry.routes.map((r) => withGrant({ ...r, path: String(r.path ?? '').replace(/^\/+/, '') }));
    const startName = entry.defaultRoute ?? (children[0]?.name as string | undefined);
    return [
      {
        path: `/:coopname/${entry.name}`,
        name: entry.name,
        component: markRaw(RemoteWorkspaceShell),
        redirect: startName ? { name: startName } : undefined,
        meta: { title: entry.title, icon: entry.icon ?? 'extension', requires: REMOTE_GRANT, requiresAuth: true },
        children,
      } as RouteRecordRaw,
    ];
  }

  function ensureRemoteWorkspace(entry: {
    name: string;
    title: string;
    extension_name: string;
    /** Название приложения из описателя фронта; нет — название стола. */
    appTitle?: string | undefined;
    icon?: string | null;
    defaultRoute?: string;
    routes: RouteRecordRaw[];
    /**
     * Права пайщика на стол пакета. Своих таблиц прав в ядре у пакета нет:
     * стол выдаёт их по роли пайщика и уровню доступа описателя (487-39).
     * Не задано — служебное право для всех вошедших.
     */
    grants?: string[];
  }): RouteRecordRaw[] {
    const routes = canonicalRemoteRoutes(entry);
    const ws = {
      name: entry.name,
      title: entry.title,
      extension_name: entry.extension_name,
      extension_title: entry.appTitle || entry.title,
      icon: entry.icon ?? 'extension',
      defaultRoute: entry.defaultRoute,
      grants: entry.grants ?? [REMOTE_GRANT],
      routes,
    } as unknown as IDesktop['workspaces'][number];
    remoteWorkspaces.value = { ...remoteWorkspaces.value, [entry.name]: ws };
    mergeRemoteWorkspaces();
    return routes;
  }

  /**
   * Столы одного пакета снимаются сразу — в момент отписки, не дожидаясь, пока
   * узел перестанет отдавать его фронт (27.10.2026: стол висел в меню до
   * полуминуты после «Подписка отменена»).
   */
  function dropRemoteWorkspacesOf(packageId: string): void {
    const next: Record<string, IDesktop['workspaces'][number]> = {};
    for (const [name, ws] of Object.entries(remoteWorkspaces.value)) {
      if ((ws as any).extension_name === packageId) removeWorkspace(name);
      else next[name] = ws;
    }
    remoteWorkspaces.value = next;
  }

  /** Столы пакетов, которых больше нет среди установленных, снимаются с рабочего стола. */
  function keepRemoteWorkspaces(names: Set<string>): void {
    const next: Record<string, IDesktop['workspaces'][number]> = {};
    for (const [name, ws] of Object.entries(remoteWorkspaces.value)) {
      if (names.has(name)) next[name] = ws;
      else removeWorkspace(name);
    }
    remoteWorkspaces.value = next;
  }

  function mergeRemoteWorkspaces(): void {
    if (!currentDesktop.value) return;
    for (const ws of Object.values(remoteWorkspaces.value)) {
      const list = currentDesktop.value.workspaces;
      const idx = list.findIndex((w) => w.name === ws.name);
      if (idx === -1) {
        currentDesktop.value.workspaces = [...list, ws];
        continue;
      }
      // Повторная регистрация того же стола (обновление пакета, новый канон
      // маршрутов) заменяет прежнюю запись; встроенный стол с тем же именем не трогаем.
      const isRemote = (((list[idx] as any).grants as string[] | null) ?? []).includes(REMOTE_GRANT);
      if (isRemote && list[idx] !== ws) {
        currentDesktop.value.workspaces = [...list.slice(0, idx), ws, ...list.slice(idx + 1)];
      }
    }
  }

  // Методы для управления навигацией
  function setBackNavigationButton(button: IBackNavigationButton) {
    if (!currentDesktop.value) return;
    currentDesktop.value.backNavigationButton = button;
  }

  function removeBackNavigationButton(componentId: string) {
    if (!currentDesktop.value) return;
    if (
      currentDesktop.value.backNavigationButton?.componentId === componentId
    ) {
      currentDesktop.value.backNavigationButton = null;
    }
  }

  const backNavigationButton = computed(
    () => currentDesktop.value?.backNavigationButton,
  );

  // Переопределение заголовка шапки (см. pageTitleOverride выше).
  function setPageTitleOverride(title: string) {
    pageTitleOverride.value = title;
  }
  function clearPageTitleOverride() {
    pageTitleOverride.value = null;
  }

  // Функция для управления состоянием загрузки
  function setWorkspaceChanging(value: boolean) {
    isWorkspaceChanging.value = value;
  }

  // Методы для управления левым drawer
  function toggleLeftDrawer() {
    if (typeof window !== 'undefined' && window.innerWidth < MOBILE_WIDTH) {
      markMenuHintSeen();
    }
    leftDrawerOpen.value = !leftDrawerOpen.value;
  }

  function setLeftDrawerOpen(value: boolean) {
    leftDrawerOpen.value = value;
  }

  function closeLeftDrawerOnMobile() {
    // Проверяем, является ли устройство мобильным
    const isMobile = window.innerWidth < 768;
    if (isMobile) {
      leftDrawerOpen.value = false;
    }
  }

  // Новый метод: получить данные маршрута по умолчанию без выполнения перехода
  function getDefaultPageRoute(): {
    name: string;
    params: Record<string, any>;
  } | null {
    const { info } = systemStore;
    const session = sessionStore;

    if (!currentDesktop.value || !activeWorkspaceName.value) {
      return null;
    }

    // Найти текущий рабочий стол
    const currentWorkspace = currentDesktop.value.workspaces.find(
      (ws) => ws.name === activeWorkspaceName.value,
    );

    if (!currentWorkspace) {
      return null;
    }

    // Пока онбординг кооператива не завершён, стол со страницей онбординга
    // (условие видимости '!isOnboardingHidden') открывается на ней — раньше
    // настроенной стартовой страницы и defaultRoute. Иначе первый вход
    // председателя после установки вёл на «Запросы одобрений» (тестнет, 20.10.2026).
    const workspaceName = activeWorkspaceName.value;
    if (!info?.settings?.onboarding_completed_at) {
      const wsMenu = workspaceMenus.value.find((menu) => menu.workspaceName === workspaceName);
      const onboardingPage = ((wsMenu?.mainRoute?.children ?? []) as RouteRecordRaw[]).find(
        (child) =>
          (child.meta as RouteMeta | undefined)?.conditions === '!isOnboardingHidden' &&
          isPageVisible(child.meta as RouteMeta, workspaceName),
      );
      if (onboardingPage?.name) {
        return { name: onboardingPage.name as string, params: { coopname: info.coopname } };
      }
    }

    // Проверяем, есть ли настроенный маршрут для текущего рабочего стола
    let configuredRoute: string | undefined;

    // Authorized-маршрут — только для принятых советом (см. isFullyActive).
    // На created/joined/payed/registered отдаём non_authorized_default_route.
    if (session.isFullyActive) {
      configuredRoute = info?.settings?.authorized_default_route;
    } else {
      configuredRoute = info?.settings?.non_authorized_default_route;
    }

    // Если настроенный маршрут существует, используем его
    if (configuredRoute) {
      // Глобальные маршруты (не принадлежащие конкретному workspace)
      const globalRoutes = ['signin', 'signup', 'lostkey', 'resetkey', 'recover', 'recoverConfirm', 'invite'];
      if (globalRoutes.includes(configuredRoute)) {
        return {
          name: configuredRoute,
          params: { coopname: info.coopname },
        };
      }

      // Проверяем, что маршрут принадлежит текущему рабочему столу
      const ws = workspaceMenus.value.find(
        (menu) => menu.workspaceName === activeWorkspaceName.value,
      );
      if (
        ws &&
        ws.mainRoute &&
        ws.mainRoute.children &&
        ws.mainRoute.children.some((child: any) => child.name === configuredRoute)
      ) {
        return {
          name: configuredRoute,
          params: { coopname: info.coopname },
        };
      }
    }

    const ws = workspaceMenus.value.find(
      (menu) => menu.workspaceName === activeWorkspaceName.value,
    );
    const children = (ws?.mainRoute?.children ?? []) as RouteRecordRaw[];

    // defaultRoute рабочего стола — но только если он доступен текущему
    // пользователю по канону grants (иначе попали бы на permissionDenied,
    // напр. председатель до принятия ЦПП и admin-defaultRoute «Модерация»).
    const defaultRouteName = (currentWorkspace as any).defaultRoute as string | undefined;
    if (defaultRouteName) {
      const defaultChild = children.find((c) => c.name === defaultRouteName);
      if (
        defaultChild &&
        isPageVisible(defaultChild.meta as RouteMeta, activeWorkspaceName.value)
      ) {
        return { name: defaultRouteName, params: { coopname: info.coopname } };
      }
    }

    // Дефолт закрыт — значит допуска в стол нет. Сначала пробуем шлюз стола
    // (`meta.gate`): именно на нём допуск и получают. Только потом — первая
    // доступная страница, порядок которой в install.ts случаен.
    const gate = gateRouteFor(activeWorkspaceName.value as string);
    if (gate) {
      return { name: gate.name, params: { coopname: info.coopname } };
    }

    // Скрытые страницы (`meta.hidden`) — служебные: подтверждение выхода по
    // ссылке из письма, карточка записи. Стартовой они не бывают: гость без
    // доступного стола попадал на «Не удалось подтвердить выход» (09.12.2026).
    const firstVisible = children.find(
      (c) =>
        !(c.meta as RouteMeta | undefined)?.hidden &&
        isPageVisible(c.meta as RouteMeta, activeWorkspaceName.value as string),
    );
    if (firstVisible?.name) {
      return { name: firstVisible.name as string, params: { coopname: info.coopname } };
    }

    // Гостю открыть нечего — вход в кабинет, а не пустой экран.
    if (!session.isAuth) {
      return { name: 'signin', params: { coopname: info.coopname } };
    }

    return null;
  }

  /**
   * Первый доступный пайщику маршрут расширения (по канону grants): идём по
   * видимым столам расширения и берём первую видимую страницу. Используется
   * для редиректа после установки/включения — чтобы привести на то, что
   * пользователю реально доступно (напр. страница подключения ЦПП до онбординга,
   * а не дефолтный admin-роут, который ещё закрыт).
   */
  function firstAccessibleRoute(extensionName: string): { name: string } | null {
    const desks = workspaceMenus.value.filter(
      (m) => m.extensionName === extensionName && isWorkspaceVisible(m),
    );
    for (const desk of desks) {
      const children = (desk.mainRoute?.children ?? []) as RouteRecordRaw[];
      const visible = children.find((c) =>
        isPageVisible(c.meta as RouteMeta, desk.workspaceName),
      );
      if (visible?.name) return { name: String(visible.name) };
    }
    return null;
  }

  /**
   * Стол выбран, а его страницы в маршрутизаторе нет. Крутилку снять, пайщику
   * сказать прямо, в GlitchTip — название стола: без него GlitchTip показывал событие
   * как «No error message» (C28-103, #84 и #85).
   */
  function reportUnavailableWorkspace(routeName: string, error?: unknown): void {
    isWorkspaceChanging.value = false;
    const workspace = String(activeWorkspaceName.value ?? '');
    const title = workspaceMenus.value.find((m) => m.workspaceName === workspace)?.title || workspace;
    Sentry.captureException(
      // i18n-ignore: техническое сообщение для GlitchTip, пайщик его не видит
      error instanceof Error && error.message ? error : new Error(`Стол без маршрута: ${workspace} → ${routeName}`),
      { tags: { workspace, route: routeName } },
    );
    FailAlert(t('desktop.workspaceSwitch.unavailable', { title }));
  }

  // Перейти на страницу по умолчанию выбранного стола.
  /** Переход на первую страницу стола; обещание завершается вместе с переходом. */
  function goToDefaultPage(router: Router): Promise<void> {
    const defaultPageRoute = getDefaultPageRoute();

    if (!defaultPageRoute) {
      isWorkspaceChanging.value = false;
      return Promise.resolve();
    }

    // Маршрута нет — `router.push` бросает исключение сразу, ещё до обещания,
    // и `.finally` ниже не срабатывал: крутилка смены стола оставалась на экране до
    // перезагрузки страницы (C28-103: 26.11 и 02.12, ВОСХОД). Проверяем заранее.
    if (!router.hasRoute(defaultPageRoute.name)) {
      reportUnavailableWorkspace(defaultPageRoute.name);
      syncActiveWorkspaceFromRoute(router.currentRoute.value.matched.map((m) => m.name));
      return Promise.resolve();
    }

    try {
      // Крутилку снимаем, когда переход завершён (или отменён), а не по таймеру.
      return router
        .push(defaultPageRoute)
        .then(() => undefined)
        .finally(() => {
          isWorkspaceChanging.value = false;
        });
    } catch (error) {
      reportUnavailableWorkspace(defaultPageRoute.name, error);
      syncActiveWorkspaceFromRoute(router.currentRoute.value.matched.map((m) => m.name));
      return Promise.resolve();
    }
  }

  return {
    currentDesktop,
    loadedForUsername,
    applyServerDesktop,
    isWorkspaceChanging,
    leftDrawerOpen,
    menuHintSeen,
    loadDesktop,
    setRoutes,
    workspaceMenus,
    // Канон авторизации столов (grants)
    hasGrant,
    isPageVisible,
    isWorkspaceVisible,
    hasRouteAccess,
    workspaceNameFromRoute,
    gateRouteFor,
    firstAccessibleRoute,
    activeWorkspaceName,
    selectWorkspace,
    syncActiveWorkspaceFromRoute,
    selectDefaultWorkspace,
    activeSecondLevelRoutes,
    registerWorkspaceMenus,
    removeWorkspace,
    ensureRemoteWorkspace,
    dropRemoteWorkspacesOf,
    keepRemoteWorkspaces,
    getDefaultPageRoute,
    goToDefaultPage,
    reportUnavailableWorkspace,
    setWorkspaceChanging,
    toggleLeftDrawer,
    setLeftDrawerOpen,
    closeLeftDrawerOnMobile,
    // Новые методы
    setBackNavigationButton,
    removeBackNavigationButton,
    backNavigationButton,
    pageTitleOverride,
    setPageTitleOverride,
    clearPageTitleOverride,
  };
});
