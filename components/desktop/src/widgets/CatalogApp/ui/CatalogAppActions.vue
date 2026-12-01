<template lang="pug">
//- Действия над приложением из каталога — тем же порядком, что у встроенного:
//- подписаться → (настройки) → включить/выключить, отписаться.
.catalog-app-actions
  template(v-if='!live')
    //- Подписка — экраном шагов вместо страницы приложения: права ядра →
    //- итог со стоимостью → «Подписаться» (слово владельца 28.11.2026).
    BaseButton.full-width(variant='primary', type='button', :disabled='!canManage', @click='openSubscribe')
      | {{ subscribeLabel }}
    //- Подписка не оплачена в срок: она остаётся в счёте оператора, и хаб
    //- спишет её вместе со счётом при пополнении кошелька. Отказаться от
    //- приложения председатель может здесь же (28.11.2026).
    BaseButton.full-width(
      v-if='app.subscription',
      variant='danger',
      type='button',
      :loading='busy === "unsubscribe"',
      :disabled='!canManage || !!busy',
      @click='unsubscribe'
    ) {{ $t('catalogApp.actions.unsubscribe') }}
    p.catalog-app-actions__hint(v-if='!canManage') {{ $t('catalogApp.actions.chairmanOnly') }}

  template(v-else)
    BaseButton.full-width(variant='secondary', type='button', :disabled='!canManage', @click='openSettings')
      | {{ $t('catalogApp.actions.settings') }}
    .catalog-app-actions__row
      BaseButton(
        v-if='app.enabled',
        variant='secondary',
        type='button',
        :loading='busy === "toggle"',
        :disabled='!canManage || !!busy',
        @click='toggle(false)'
      ) {{ $t('catalogApp.actions.disable') }}
      BaseButton(
        v-else,
        variant='primary',
        type='button',
        :loading='busy === "toggle"',
        :disabled='!canManage || !!busy',
        @click='toggle(true)'
      ) {{ $t('catalogApp.actions.enable') }}
      //- Отменённая подписка дорабатывает период: вместо отписки —
      //- возобновление с прежним сроком (29.11.2026).
      BaseButton(
        v-if='cancelled',
        variant='primary',
        type='button',
        :disabled='!canManage || !!busy',
        @click='openSubscribe'
      ) {{ $t('catalogApp.actions.resume') }}
      BaseButton(
        v-else,
        variant='danger',
        type='button',
        :loading='busy === "unsubscribe"',
        :disabled='!canManage || !!busy',
        @click='unsubscribe'
      ) {{ $t('catalogApp.actions.unsubscribe') }}
    //- Ход установки — в правой зоне страницы во всю ширину (слово
    //- владельца 01.12.2026); столы пакета — тем же блоком, что у встроенного.
    DesktopsList(v-if='deskReady', :desktops='packageDesktops')

</template>

<script lang="ts" setup>
import { computed, ref, toRef } from 'vue';
import { useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import { BaseButton } from '@coopenomics/ui-kit';
import { useConfirm } from 'src/shared/lib/composables';
import { FailAlert, SuccessAlert } from 'src/shared/api/alerts';
import { t } from 'src/shared/i18n';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, isLiveSubscription, runsAfterCancel, useCatalogAppStore } from 'src/entities/CatalogApp';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { DesktopsList } from 'src/widgets/ExtensionDesktopsList';
import { useCatalogAppDesk } from '../lib/useCatalogAppDesk';

const props = defineProps<{ app: CatalogApp }>();

const router = useRouter();
const store = useCatalogAppStore();
const desktop = useDesktopStore();
const { confirm } = useConfirm();

const live = computed(() => isLiveSubscription(props.app.subscription));
const cancelled = computed(() => runsAfterCancel(props.app.subscription));
const { deskReady, packageDesktops } = useCatalogAppDesk(toRef(props, 'app'));
// Действия — по праву `Apps:manage`; совет видит страницу, но кнопки закрыты.
const canManage = computed(() => desktop.hasGrant('apps', 'Apps:manage'));

const busy = ref<'toggle' | 'unsubscribe' | null>(null);

/** Кнопка подписки: пробный срок, возобновление неоплаченной подписки либо новая подписка. */
const subscribeLabel = computed(() => {
  if (props.app.subscription) return t('catalogApp.actions.resume');
  return props.app.trialDays > 0
    ? t('catalogApp.actions.tryFree', { days: props.app.trialDays })
    : t('catalogApp.actions.subscribe');
});
const openSubscribe = () => {
  void router.push({ name: 'extension-install', params: { name: props.app.packageId } });
};

async function toggle(enabled: boolean): Promise<void> {
  busy.value = 'toggle';
  try {
    await store.setEnabled(props.app.packageId, enabled);
    await runRemotePass(router);
    SuccessAlert(enabled ? t('catalogApp.actions.enabled', { title: props.app.title }) : t('catalogApp.actions.disabledDone', { title: props.app.title }));
  } catch (e) {
    FailAlert(e);
  } finally {
    busy.value = null;
  }
}

async function unsubscribe(): Promise<void> {
  const ok = await confirm({
    title: t('catalogApp.unsubscribe.title', { title: props.app.title }),
    message: t('catalogApp.unsubscribe.message'),
    confirmLabel: t('catalogApp.actions.unsubscribe'),
    danger: true,
  });
  if (!ok) return;
  busy.value = 'unsubscribe';
  try {
    const result = await store.unsubscribe(props.app.packageId);
    if (result.status === Zeus.UnsubscribePackageStatus.CANCELLED || result.status === Zeus.UnsubscribePackageStatus.NOT_SUBSCRIBED) {
      // Стол пакета снимается в момент отписки; проход по пакетам затем сверяет список с узлом.
      desktop.dropRemoteWorkspacesOf(props.app.packageId);
      await runRemotePass(router);
      SuccessAlert(t('catalogApp.unsubscribe.done', { title: props.app.title }));
    } else {
      FailAlert(result.error || t('catalogApp.subscribe.failed'));
    }
  } catch (e) {
    FailAlert(e);
  } finally {
    busy.value = null;
  }
}

/**
 * Настройки приложения каталога (487-48): страница `settings` рабочего стола
 * приложения, если приложение её объявило (ключи сервисов, часы отправки);
 * иначе — общая страница настроек пакета.
 */
const appSettingsRoute = computed(() => {
  const desk = packageDesktops.value.find((item) => router.hasRoute(`${item.name}-settings`));
  return desk ? `${desk.name}-settings` : null;
});
const openSettings = () => {
  if (appSettingsRoute.value) {
    router.push({ name: appSettingsRoute.value });
    return;
  }
  router.push({ name: 'extension-settings', params: { name: props.app.packageId } });
};
</script>

<style scoped lang="scss">
.catalog-app-actions {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.catalog-app-actions__row {
  display: flex;
  gap: var(--p-2, 8px);
  > * {
    flex: 1;
    min-width: 0;
  }
}

.catalog-app-actions__hint {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
