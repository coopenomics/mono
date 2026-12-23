<template lang="pug">
//- reveal только на мобильном: при прокрутке вниз шапка уезжает и отдаёт
//- контенту свои 56px, при прокрутке вверх возвращается. На десктопе она
//- всегда на месте — там места хватает. Работает на страницах, которые
//- прокручиваются окном; страницы с фиксированной оболочкой
//- (`height: 100vh - topbar` + внутренний скролл) окно не двигают, поэтому
//- на них фиксация снимается медиазапросом — см. .component-page-shell.
q-header.app-q-header(ref='headerRef', :bordered='false', :reveal='isMobile')
  //- Бургер показываем только там, где дровер вообще существует: он живёт
  //- внутри рабочего стола кооператива (layout рендерит его при
  //- showDrawer && loggedIn). На страницах вне стола — публичных положениях,
  //- например, — кнопка открывала бы пустоту.
  AppHeader(
    :show-menu-button='loggedIn && showDrawer',
    :menu-hint='menuHint',
    @toggle-menu="emit('toggle-left-drawer')"
  )
    //- Логотип с названием ведёт гостя на стартовую страницу кооператива
    //- (слово владельца 09.12.2026); название не выделяется, как кнопка.
    template(v-if='!loggedIn && coopTitle', #brand)
      a.app-q-header__home(
        href='#',
        :aria-label='coopTitle',
        @click.prevent='goHome'
      )
        span.app-q-header__logo
          span.app-q-header__logo-svg(v-html='logoSvg', aria-hidden='true')
        b {{ coopTitle }}

    template(v-if='loggedIn', #crumb)
      BackButton
      //- Хлебные крошки: путь внутри рабочего стола (например
      //- «Отчётность › Календарь»). Последняя крошка — текущая страница
      //- (ink, bold), предыдущие — приглушённый родитель, между ними
      //- chevron. Корень стола в крошку не выводим. Detail-страница может
      //- задать своё имя через desktopStore.setPageTitleOverride — тогда
      //- крошка одна (название сущности).
      template(v-for='(crumb, idx) in crumbs', :key='idx')
        b(v-if='idx === crumbs.length - 1') {{ crumb }}
        span(v-else) {{ crumb }}
        q-icon(v-if='idx < crumbs.length - 1', name='chevron_right')

    //- Host рендерится БЕЗУСЛОВНО (без v-if='loggedIn'), чтобы цель Teleport
    //- '#header-actions-host' всегда существовала в DOM. Иначе сразу после
    //- регистрации навигация на стол происходит раньше, чем loggedIn (зависит
    //- от async session.isAuth/isRegistrationComplete) станет true → цель
    //- отсутствует → Vue пишет "Failed to locate Teleport target". Видимость
    //- блока действий регулируется CSS по наличию телепортированного контента
    //- (.topbar__actions:has(> .header-actions-host:only-child:empty){display:none}).
    template(#actions)
      //- Старый механизм (useHeaderActions store) — для страниц, ещё не
      //- переведённых на Teleport; удалим, когда мигрируем все.
      component(
        v-for='action in headerActions',
        :key='action.id',
        :is='action.component',
        v-bind='action.props'
      )
      //- Новый механизм: страница телепортирует свои действия сюда
      //- через <Teleport to="#header-actions-host">.
      span#header-actions-host.header-actions-host

    template(v-if='loggedIn && isClient', #notifications)
      NotificationCenter

    template(#theme)
      ThemeToggle(:is-mobile='isMobile', :show-text='false', :as-button='true')

    template(v-if='!loggedIn', #profile)
      BaseButton(
        v-if="showRegisterButton && !is('signup') && !is('install')",
        variant='primary',
        @click='signup'
      ) {{ $t('header.header.signupButton') }}
      BaseButton(
        v-if="showRegisterButton && is('signup')",
        variant='primary',
        @click='login'
      ) {{ $t('header.header.loginButton') }}
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import config from 'src/app/config';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { useWindowSize, useHeaderActionsReader } from 'src/shared/hooks';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { AppHeader } from 'src/shared/ui/layout/AppHeader';
import { ThemeToggle } from 'src/shared/ui/layout';
import { BackButton } from 'src/widgets/Header/BackButton';
import { NotificationCenter } from 'src/widgets/NotificationCenter';
import logoSvg from 'src/assets/logo.svg?raw';
import { useGoHome } from 'src/shared/lib/navigation/useGoHome';
import { t } from 'src/shared/i18n';

const props = defineProps({
  showDrawer: {
    type: Boolean,
    required: true,
  },
});

const emit = defineEmits<{
  'toggle-left-drawer': [];
}>();

const route = useRoute();
const router = useRouter();
const session = useSessionStore();
const systemStore = useSystemStore();
const { isMobile } = useWindowSize();
const { headerActions } = useHeaderActionsReader();
const desktopStore = useDesktopStore();
const goHome = useGoHome();

const isClient = computed(() => Boolean(process.env.CLIENT));
const mounted = ref(false);
const headerRef = ref<ComponentPublicInstance | null>(null);
let headerResizeObserver: ResizeObserver | null = null;

// Публикуем реальную высоту шапки в `--p-topbar-actual-h`: на мобильном при
// наличии кнопок действий шапка вырастает до двух строк (~102px вместо 56px),
// и липкие полосы (.tabbar, бар документа) без реальной высоты оказывались под
// второй строкой шапки.
const publishTopbarHeight = (el: HTMLElement): void => {
  const height = Math.round(el.getBoundingClientRect().height);
  if (height > 0) {
    document.documentElement.style.setProperty('--p-topbar-actual-h', `${height}px`);
  }
};

onMounted(() => {
  mounted.value = true;
  const el = headerRef.value?.$el as HTMLElement | undefined;
  if (el && typeof ResizeObserver !== 'undefined') {
    publishTopbarHeight(el);
    headerResizeObserver = new ResizeObserver(() => publishTopbarHeight(el));
    headerResizeObserver.observe(el);
  }
});

onBeforeUnmount(() => {
  headerResizeObserver?.disconnect();
  headerResizeObserver = null;
  if (typeof document !== 'undefined') {
    document.documentElement.style.removeProperty('--p-topbar-actual-h');
  }
});

const loggedIn = computed(
  () => session.isRegistrationComplete && session.isAuth,
);

/** Кружок на бургере — телефон, меню стола ещё ни разу не открывали. */
const menuHint = computed(
  () =>
    mounted.value &&
    isMobile.value &&
    loggedIn.value &&
    props.showDrawer &&
    !desktopStore.menuHintSeen,
);

// Заголовок страницы в шапке — ОДНА крошка: имя текущей страницы («Описание
// компонента», «Задача компонента»). Полная цепочка («Проекты › Компонент ›
// Описание компонента») отсюда убрана намеренно: она не помещалась даже на
// широком экране, а на узком последняя крошка схлопывалась в ноль и от пути
// оставался огрызок со стрелкой в никуда. Ориентир по месту в дереве даёт
// контент страницы (ProjectPathWidget / ComponentToProjectPathWidget) и полоса
// табов, а не шапка. На мобильном крошка скрывается целиком — см. правило
// `.topbar__crumb` в components.css.
// Detail-страница задаёт своё имя через desktopStore.setPageTitleOverride —
// оно перекрывает имя маршрута (название сущности).
const crumbs = computed<string[]>(() => {
  if (desktopStore.pageTitleOverride) return [desktopStore.pageTitleOverride];
  const titled = route.matched.filter((r) => r.meta?.title);
  const current = titled[titled.length - 1];
  return current ? [current.meta!.title as string] : [];
});

const coopTitle = computed<string>(() => {
  const status = systemStore.info.system_status;
  if (
    status === Zeus.SystemStatus.install ||
    status === Zeus.SystemStatus.initialized
  ) {
    return t('header.header.installStatus');
  }
  return `${systemStore.info.vars?.short_abbr ?? ''} ${systemStore.info.vars?.name ?? ''}`.trim();
});

const showRegisterButton = computed(() => {
  if (loggedIn.value) return false;
  return config.registrator.showRegisterButton;
});

const is = (what: string): boolean => route.name === what;

function signup(): void {
  void router.push({
    name: 'signup',
    params: { coopname: systemStore.info.coopname },
  });
}

function login(): void {
  void router.push({
    name: 'signin',
    params: { coopname: systemStore.info.coopname },
  });
}
</script>

<style scoped>
.app-q-header {
  background: var(--p-canvas);
  color: var(--p-ink);
  box-shadow: none;
}
/* Бренд-логотип на странице без логина — тот же приём, что в личном
   кабинете (WorkspaceSwitcher): inline-SVG через v-html в зелёном квадрате,
   logo.svg на fill:currentColor наследует color. Зелёный одинаков в обеих
   темах, поэтому переключение темы не требуется. */
.app-q-header__home {
  display: inline-flex;
  align-items: center;
  gap: inherit;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}

.app-q-header__logo {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--p-primary-soft);
  color: var(--p-primary);
  border-radius: var(--p-r-sm, 8px);
}
.app-q-header__logo-svg {
  display: inline-flex;
  width: 16px;
  height: 16px;
  line-height: 0;
}
.app-q-header__logo-svg :deep(svg) {
  width: 100%;
  height: 100%;
}
/* Teleport-host для действий страницы: прозрачен для layout —
   телепортированные кнопки становятся прямыми flex-детьми .topbar__actions. */
.header-actions-host {
  display: contents;
}
</style>
