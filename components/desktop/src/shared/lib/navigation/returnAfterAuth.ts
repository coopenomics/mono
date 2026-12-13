import { LocalStorage } from 'quasar';
import type { Router } from 'vue-router';
import { useDesktopStore } from 'src/entities/Desktop/model';

/**
 * Адрес возврата после входа и регистрации. Человека увели со страницы на вход
 * либо регистрацию — страж навигации с защищённой страницы или кнопка
 * действия, доступного только пайщику. Адрес лежит в хранилище браузера и
 * переживает перезагрузку: регистрация идёт шагами и может занять дни.
 * Применяется один раз — после входа либо после завершения регистрации.
 */
const STORAGE_KEY = 'redirectAfterLogin';

/** Запомнить, куда вернуть человека после входа либо регистрации. */
export function rememberReturnAfterAuth(href: string): void {
  if (!process.env.CLIENT || !href) return;
  LocalStorage.set(STORAGE_KEY, href);
}

/**
 * Уйти по запомненному адресу и забыть его.
 * Если у вошедшего/нового пайщика нет прав на этот маршрут (например, адрес
 * остался от прошлой сессии председателя или закрытого стола), возвращаем
 * `false` — вызывающий переведёт человека на стартовую страницу его стола
 * вместо экрана «Недостаточно прав доступа».
 * @returns `false` — адреса нет или нет доступа, вызывающий ведёт человека сам
 */
export function goToReturnAfterAuth(router: Router): boolean {
  if (!process.env.CLIENT) return false;
  const redirectUrl = LocalStorage.getItem(STORAGE_KEY) as string;
  if (!redirectUrl) return false;
  LocalStorage.remove(STORAGE_KEY);
  try {
    let targetPath: string | null = null;
    if (redirectUrl.startsWith('#')) {
      targetPath = redirectUrl.substring(1);
    } else {
      const url = new URL(redirectUrl, window.location.origin);
      if (url.origin === window.location.origin) {
        targetPath = url.pathname + url.search;
      } else {
        window.location.href = redirectUrl;
        return true;
      }
    }
    if (!targetPath) return false;

    const resolved = router.resolve(targetPath);
    if (resolved.name === 'NotFound' || resolved.name === 'permissionDenied') {
      return false;
    }

    const desktops = useDesktopStore();
    const matchedNames = resolved.matched.map((r) => r.name ?? null);
    const hasAccess = desktops.hasRouteAccess(matchedNames, resolved.meta);
    const wsName = desktops.workspaceNameFromRoute(matchedNames);
    const hasGate = Boolean(wsName && desktops.gateRouteFor(wsName));

    if (!hasAccess && !hasGate) {
      return false;
    }

    void router.push(targetPath);
  } catch (e) {
    console.error('Error parsing URL, using direct navigation', e);
    return false;
  }
  return true;
}
