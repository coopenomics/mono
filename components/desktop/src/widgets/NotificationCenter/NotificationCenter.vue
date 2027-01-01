<template lang="pug">
.notification-bell
  button.icon-btn(type='button', :aria-label='$t("notificationCenter.notificationCenter.ariaLabel")')
    q-icon(name='notifications')
    BaseBadge.notification-bell__count(
      v-if='store.unreadCount',
      variant='accent'
    ) {{ badgeLabel }}
    q-menu(
      ref='menuRef',
      class='notification-center-menu',
      anchor='bottom right',
      self='top right',
      :offset='[0, 8]',
      @show='onOpen'
    )
      .notification-bell__menu
        NotificationPanel(
          :notifications='store.items',
          :loading='store.loading',
          :show-view-all='false',
          @open='onOpenNotification',
          @mark-all-read='onMarkAllRead'
        )
        //- Управление push-подпиской ЭТОГО устройства. Колокольчик —
        //- единственное место, куда это логично встаёт (отдельной страницы
        //- управления устройствами пока нет). Strip показываем ТОЛЬКО когда
        //- SW реально активен (hasServiceWorker) — иначе кнопка кликалась бы
        //- вхолостую («Service Worker не активен»). В dev/без-PWA не рисуем
        //- ничего (не путать с «браузер не поддерживает»).
        .push-strip(v-if='session.isAuth && pushSupport.isSupported && hasServiceWorker')
          .push-strip__status
            q-icon.push-strip__icon(
              :name='pushStatusIcon',
              :class='pushStatusClass',
              size='18px'
            )
            span.push-strip__text {{ pushStatusText }}
          BaseButton.push-strip__action(
            v-if='pushSupport.permission !== "denied"',
            :variant='isThisDeviceSubscribed ? "ghost" : "primary"',
            size='sm',
            :loading='isProcessing',
            @click='onPushAction'
          ) {{ isThisDeviceSubscribed ? $t('notificationCenter.notificationCenter.resubscribe') : $t('notificationCenter.notificationCenter.enableOnDevice') }}
        .push-strip(v-else-if='session.isAuth && !pushSupport.isSupported')
          .push-strip__status
            q-icon.push-strip__icon(name='notifications_off', size='18px')
            span.push-strip__text {{ $t('notificationCenter.notificationCenter.browserUnsupported') }}
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { QMenu } from 'quasar';
import { BaseBadge, BaseButton } from '@coopenomics/ui-kit';
import { NotificationCenter as NotificationPanel } from 'src/shared/ui/domain/NotificationCenter';
import { useWebPushNotifications } from 'src/features/WebPushNotifications';
import { useSessionStore } from 'src/entities/Session';
import { useNotificationInboxStore } from './model';
import { t } from 'src/shared/i18n';

const store = useNotificationInboxStore();
const session = useSessionStore();
const push = useWebPushNotifications();
const router = useRouter();
const menuRef = ref<QMenu | null>(null);

// Локальные алиасы: вложенные под push.* ref'ы в шаблоне не авто-разворачиваются.
const pushSupport = computed(() => push.support.value);
const hasServiceWorker = computed(() => push.hasActiveServiceWorker.value);
const isThisDeviceSubscribed = computed(() => push.isThisDeviceSubscribed.value);
const isProcessing = computed(() => push.isProcessing.value);

const badgeLabel = computed(() => (store.unreadCount > 99 ? '99+' : String(store.unreadCount)));

const pushStatusText = computed(() => {
  if (pushSupport.value.permission === 'denied') {
    return t('notificationCenter.notificationCenter.blockedInBrowser');
  }
  return isThisDeviceSubscribed.value
    ? t('notificationCenter.notificationCenter.enabledOnDevice')
    : t('notificationCenter.notificationCenter.disabledOnDevice');
});

const pushStatusIcon = computed(() => {
  if (pushSupport.value.permission === 'denied') return 'notifications_off';
  return isThisDeviceSubscribed.value ? 'notifications_active' : 'notifications_none';
});

const pushStatusClass = computed(() => ({
  'push-strip__icon--ok': isThisDeviceSubscribed.value && pushSupport.value.permission !== 'denied',
  'push-strip__icon--warn': pushSupport.value.permission === 'denied',
}));

function onOpen(): void {
  void store.loadInbox(true);
  // Освежаем состояние подписки этого устройства при каждом открытии.
  void push.loadUserSubscriptions().then(() => push.refreshDeviceState());
}

function onOpenNotification(id: string): void {
  void store.markRead(id);
  // Уведомление с deep-link'ом не просто «прочитывается» — ведёт к действию
  // (например, «вход с нового устройства» → активные сессии в настройках).
  const item = store.items.find((i) => i.id === id);
  // Ссылка, которой нет среди маршрутов стола, не уводит со страницы.
  if (item?.link && router.resolve(item.link).matched.length > 0) {
    menuRef.value?.hide();
    void router.push(item.link);
  }
}

function onMarkAllRead(): void {
  void store.markAllRead();
}

async function onPushAction(): Promise<void> {
  if (isThisDeviceSubscribed.value) {
    await push.resubscribe();
  } else {
    await push.subscribe();
  }
  await push.refreshDeviceState();
}

onMounted(() => {
  if (process.env.CLIENT) store.startWatching();
});

onBeforeUnmount(() => {
  store.stopWatching();
});
</script>

<style scoped>
.notification-bell {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin-right: 6px;
}

/* Компактный микро-счётчик в правом верхнем углу кнопки колокола —
   повышенная специфичность (.q-badge) перебивает базовый padding 2px 8px,
   счётчик почти не перекрывает глиф колокола и не упирается в кнопку темы. */
.notification-bell__count.q-badge {
  position: absolute;
  top: -2px;
  right: -3px;
  transform: translate(35%, -15%);
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  font-size: var(--p-fs-meta, 12px);
  font-weight: 600;
  line-height: 15px;
  font-variant-numeric: tabular-nums;
  border-radius: var(--p-r-pill);
  box-shadow: inset 0 0 0 1px var(--p-primary-line), 0 0 0 2px var(--p-canvas);
  pointer-events: none;
}

.notification-bell__menu {
  display: flex;
  flex-direction: column;
}

/* Полоса управления push-подпиской под списком уведомлений. */
.push-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: var(--p-2, 8px);
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
  background: var(--p-surface);
}

.push-strip__status {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
  min-width: 0;
  flex: 1 1 auto;
}

/* Кнопка не сжимается и не переносит подпись (на узких экранах «Включить на
   устройстве» ломалось на 2 строки и распирало полосу). */
.push-strip__action {
  flex: 0 0 auto;
  white-space: nowrap;
}

.push-strip__icon {
  flex: 0 0 auto;
  color: var(--p-ink-3);
}
.push-strip__icon--ok {
  color: var(--p-pos, var(--p-primary));
}
.push-strip__icon--warn {
  color: var(--p-warn, var(--p-neg));
}

.push-strip__text {
  font-size: var(--p-fs-caption, 12px);
  line-height: var(--p-lh-body-sm, 1.4);
  color: var(--p-ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

<!-- q-menu рендерится порталом в body → стиль не может быть scoped. На мобиле
     панель раскрываем во всю ширину вьюпорта (минус мелкий зазор), а не прижатым
     справа обрубком 360px, у которого резало правый край. -->
<style>
@media (max-width: 600px) {
  .notification-center-menu.q-menu {
    left: 8px !important;
    right: 8px !important;
    width: auto !important;
    max-width: none !important;
  }
}
</style>
