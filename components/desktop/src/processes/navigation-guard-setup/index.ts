import type { Pinia } from 'pinia';
import { Router } from 'vue-router';
import { useSessionStore } from 'src/entities/Session';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useSystemStore } from 'src/entities/System/model';
import { rememberReturnAfterAuth } from 'src/shared/lib/navigation';
import { Zeus } from '@coopenomics/sdk';

// Функция для получения URL для редиректа
function getRedirectUrl(router: Router, to: any): string {
  if (process.env.CLIENT) {
    return router.resolve(to).href;
  }
  return '';
}

const isServer = typeof window === 'undefined';

/**
 * Ответ документа при серверном рендере. Корневой компонент рисует страницы
 * только после монтирования в браузере, поэтому сервер отдаёт оболочку — но код
 * ответа он обязан отдать честный: 401, когда вместо запрошенной страницы будет
 * вход, и 403, когда прав нет. Решение принимает этот же гвард на сервере, по
 * данным SSR-middleware (cookie сессии → аккаунт и стол).
 */
/**
 * Гость открыл главную раньше, чем стол подключил приложения: стартовая
 * страница гостя может жить в приложении (каталог «Стола заказов»), и гард
 * увёл его на запасную. После подключения приложений стол ведёт гостя на
 * стартовую страницу ещё раз (09.12.2026).
 */
let guestLandingPending = false;

/** Гость открывал главную; отметка снимается при чтении. */
export function takeGuestLanding(): boolean {
  const pending = guestLandingPending;
  guestLandingPending = false;
  return pending;
}

export interface ServerResponseLike {
  statusCode?: number;
}

export function setupNavigationGuard(router: Router, serverResponse?: ServerResponseLike | null, pinia?: Pinia) {
  const answer = (code: number): void => {
    if (isServer && serverResponse) serverResponse.statusCode = code;
  };
  const desktops = useDesktopStore(pinia);
  const session = useSessionStore(pinia);
  const systemStore = useSystemStore(pinia);

  const redirectToLogin = (to: any, next: any): void => {
    if (process.env.CLIENT) {
      const redirectUrl = getRedirectUrl(router, to);
      rememberReturnAfterAuth(redirectUrl);
    }
    answer(401);
    next({ name: 'login-redirect', params: { coopname: systemStore.info.coopname } });
  };

  // Данные, из которых выводятся права: аккаунт (роль) и рабочий стол (гранты).
  const desktopFresh = () =>
    Boolean(desktops.currentDesktop) &&
    desktops.loadedForUsername === session.username;
  const hasAccessData = () =>
    Boolean(session.currentUserAccount) && desktopFresh();
  // Аккаунт известен — можно судить о статусе пайщика. Пока он не загружен,
  // «не активен» и «неизвестно» — разные вещи, и переадресовывать по второму нельзя.
  const accountKnown = () => Boolean(session.currentUserAccount);

  router.beforeEach(async (to, from, next) => {
    // если требуется установка
    const allowedRoutesDuringInstall = ['install', 'invite'];
    const isIncompleteInstallMaintenance =
      systemStore.info.system_status === Zeus.SystemStatus.maintenance &&
      !systemStore.info.vars?.name;
    const requiresInstallFlow =
      systemStore.info.system_status === Zeus.SystemStatus.install ||
      systemStore.info.system_status === Zeus.SystemStatus.initialized ||
      isIncompleteInstallMaintenance;

    if (requiresInstallFlow && !allowedRoutesDuringInstall.includes(to.name as string)) {
      next({ name: 'install', params: { coopname: systemStore.info.coopname }, query: to.query });
      return;
    }
    // редирект с index
    if (to.name === 'index') {
      // Только пайщики со status='active' попадают на свой дашборд.
      // На промежуточных статусах (created/joined/payed/registered) и
      // неавторизованных — публичная главная (non_authorized_default_*).
      // Юзера не редиректим насильно: с публичной главной он сам решает
      // продолжить регистрацию (/auth/signup) или войти под другим ключом.
      if (session.isFullyActive) {
        if (!desktops.activeWorkspaceName) {
          desktops.selectDefaultWorkspace();
        }

        const defaultPageRoute = desktops.getDefaultPageRoute();
        if (defaultPageRoute) {
          next(defaultPageRoute);
        } else if (!desktopFresh()) {
          // Стол не загружен — страницы по умолчанию нет не потому, что её нет,
          // а потому что не из чего выбирать. Остаёмся на главной, а не на «404».
          console.warn('[guard] рабочий стол не загружен — главная без перенаправления');
          next();
        } else {
          next({ name: 'somethingBad' });
        }
        return;
      } else {
        // Сохранённый выбор прежнего захода не в счёт: гость попадает на
        // стартовую страницу из настроек председателя (09.12.2026).
        desktops.selectDefaultWorkspace(true);
        guestLandingPending = true;
        const defaultRoute = desktops.getDefaultPageRoute();
        if (defaultRoute) {
          next(defaultRoute);
        } else {
          next({ name: 'signup', params: { coopname: systemStore.info.coopname }, query: to.query });
        }
        return;
      }
    }

    // Адреса нет — код 404 ставит гвард: страницы на сервере не рендерятся,
    // и сама страница статус выставить не может.
    if (to.name === 'NotFound') {
      answer(404);
      next();
      return;
    }

    // Проверка авторизации для маршрутов, требующих входа
    if (to.meta?.requiresAuth && !session.isAuth) {
      redirectToLogin(to, next);
      return;
    }

    // Пайщик с WIF, но советом ещё не принят (status != active):
    // защищённые маршруты (дашборд, кошелёк, оферты) ему не показываем,
    // отправляем на публичную главную. Регистрационный путь /auth/*
    // и публичные страницы остаются доступны (он сам выберет «продолжить»).
    if (
      to.meta?.requiresAuth &&
      session.isAuth &&
      accountKnown() &&
      !session.isFullyActive &&
      !(typeof to.path === 'string' && to.path.includes('/auth/'))
    ) {
      next({ name: 'index', query: to.query });
      return;
    }

    // Проверка доступа к маршруту: канон авторизации столов (grants).
    // Стор сверяет `meta.requires` с выданными бэкендом правами. Настоящий
    // enforcement — на резолверах.
    const matchedNames = to.matched.map((r) => r.name ?? null);
    if (desktops.hasRouteAccess(matchedNames, to.meta)) {
      next();
      return;
    }

    // Права проверяются по тому, что есть в памяти. На холодном старте аккаунт
    // и стол приходят из серверного рендера по cookie сессии, дальше живут в
    // сторах; сетевых дозагрузок и ожиданий здесь нет. Если данных о правах
    // всё же нет (сервер пайщика не узнал, а клиентская загрузка сорвалась),
    // отказывать нечем — пропускаем, отказ даст резолвер.
    if (session.isAuth && !hasAccessData()) {
      console.warn('[guard] права пайщика неизвестны — пропускаем, отказ даст сервер');
      next();
      return;
    }

    // Права на страницу нет — но у стола может быть шлюз (`meta.gate`), на
    // котором пайщик получает допуск сам: подписывает оферту ЦПП и выбирает
    // пункт выдачи (заказчик), подаёт заявку на допуск (поставщик). Тогда
    // правильный ответ на «хочу в каталог» — «сначала подключение», а не
    // «недостаточно прав». На сам шлюз не перенаправляем (иначе цикл) — если
    // закрыт он, это уже честный отказ.
    const wsName = desktops.workspaceNameFromRoute(matchedNames);
    const gate = wsName ? desktops.gateRouteFor(wsName) : null;
    if (gate && gate.name !== to.name) {
      const gateParams = to.params.coopname ? { coopname: to.params.coopname } : {};
      next({ name: gate.name, params: gateParams, query: to.query });
      return;
    }

    // Права на маршрут нет, и пользователь не авторизован (при этом маршрут не
    // помечен явным исключением `requiresAuth: false` и не прошёл `hasRouteAccess`
    // как гостевой): перенаправляем на вход с возвратом, а не на 403 «Недостаточно прав».
    if (!session.isAuth && to.meta?.requiresAuth !== false) {
      redirectToLogin(to, next);
      return;
    }

    answer(403);
    next({ name: 'permissionDenied', query: to.query });
  });

  // Синхронизация активного рабочего стола с маршрутом после КАЖДОГО успешного
  // перехода: прямой заход по URL и переход кнопкой со стола А на маршрут стола Б
  // больше не оставляют активным «не тот» стол (см. DesktopStore). Только меняет
  // состояние — навигацию afterEach не инициирует, цикла не будет.
  router.afterEach((to) => {
    desktops.syncActiveWorkspaceFromRoute(to.matched.map((r) => r.name ?? null));
  });
}
