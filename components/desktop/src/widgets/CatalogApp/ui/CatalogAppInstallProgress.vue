<template lang="pug">
//- Ход установки приложения из каталога после подписки. Установка идёт на
//- узле (оркестратор получает фронт пакета), поэтому председатель видит
//- шаги, а не «вернитесь позже»: подписка оформлена → первый месяц оплачен
//- → приложение получено узлом → стол добавлен в меню. Согласие на права
//- ядра председатель даёт до подписки, на экране подписки (28.11.2026).
//- Подписка без согласия (оплачена позже, каталог не ответил на экране
//- подписки) получает шаг «Согласие на права»: установка стоит на нём, а
//- полоса хода не движется — узел ждёт председателя, а не работает.
//- Шаг оплаты есть только у подписки без пробного срока. Пока шаг не закрыт,
//- страница опрашивает узел.
//- Неудача установки видна сразу: причина и «Повторить» (487-56, находка С8).
//- До 05.12.2026 причину показывал только экран обновления, а первая
//- установка крутила бегунок без конца.
//- Обновление — только когда на узле стоит другая версия, чем в каталоге:
//- при первой установке узел знает версию раньше, чем добавлен стол, и заголовок
//- менялся на «Обновление» посреди установки (слово владельца 02.12.2026).
//- Шаг называется процессом, пока он не закрыт («Приложение устанавливается на
//- узел»), и итогом после («Приложение получено узлом»); бегунок крутится в
//- кружке и под текстом текущего шага. Прежде подписи были в прошедшем времени, а полоса
//- шла над списком — шаг, который ещё шёл, читался выполненным (слово владельца
//- 03.12.2026).
BaseCard(:title="isUpdate ? $t('catalogApp.progress.titleUpdate') : $t('catalogApp.progress.title')")
  VerticalStepper(:steps='steps', :active-key='activeKey', :completed='completedKeys', :busy='working')
    template(#active)
      q-linear-progress.catalog-app-progress__bar(v-if='working', indeterminate, color='primary', size='3px')
  template(v-if='failure')
    BaseBanner.catalog-app-progress__failure(variant='warn')
      div {{ installFailureText(failure.reason) }}
      div {{ $t('catalogApp.update.failedNote') }}
    BaseButton.catalog-app-progress__retry(
      variant='secondary',
      type='button',
      :loading='retrying',
      :disabled='!canManage || retrying',
      @click='retry'
    ) {{ $t('catalogApp.update.retry') }}
    p.catalog-app-progress__note(v-if='!canManage') {{ $t('catalogApp.update.chairmanOnly') }}
  //- Стол не подключил фронт: причина из загрузчика, а не бегунок без конца
  //- (стенд 5, 09.12.2026: приложение пропало из меню без объяснения).
  BaseBanner.catalog-app-progress__failure(v-else-if='deskFailure', variant='warn')
    div {{ $t('catalogApp.progress.deskFailed', { reason: deskFailure }) }}
    div {{ $t('catalogApp.progress.deskFailedNote') }}
  p.catalog-app-progress__note(v-else-if='!done') {{ waitsConsent ? $t('catalogApp.progress.noteConsent') : $t('catalogApp.progress.note') }}
  template(v-if='done', #footer)
    BaseButton(variant='primary', type='button', @click='openDesk') {{ $t('catalogApp.progress.openDesk') }}
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { BaseBanner, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { FailAlert } from 'src/shared/api/alerts';
import { APPS_CATALOG_LIVE, useLiveReload } from 'src/shared/lib/realtime';
import { VerticalStepper, type StepperStep } from 'src/shared/ui/domain';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, awaitsFirstPayment, isLiveSubscription, useCatalogAppStore } from 'src/entities/CatalogApp';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { t } from 'src/shared/i18n';
import { firstInstallFailure, formatRub, installFailureText, installPhaseLabel } from '../lib/presentation';
import { useCatalogAppDesk } from '../lib/useCatalogAppDesk';

const props = defineProps<{ app: CatalogApp }>();
const emit = defineEmits<{ done: [] }>();

const router = useRouter();
const desktop = useDesktopStore();
const catalog = useCatalogAppStore();

/** Шаг с двумя подписями: процесс, пока шаг не закрыт, и итог после. */
function phasedStep(key: string, isDone: boolean, process: [string, string], result: [string, string]): StepperStep {
  const [label, description] = isDone ? result : process;
  return { key, label, description };
}

const subscribed = computed(() => isLiveSubscription(props.app.subscription));
const frontendReady = computed(() => subscribed.value && props.app.installed);
/** Стол пакета зарегистрирован на рабочем столе — его видно в меню. */
const { deskReady, deskFailure } = useCatalogAppDesk(toRef(props, 'app'));
const DESK = computed(() =>
  phasedStep(
    'desk',
    deskReady.value,
    [t('catalogApp.progress.deskAdding'), t('catalogApp.progress.deskAddingHint')],
    [t('catalogApp.progress.desk'), t('catalogApp.progress.deskHint')],
  ),
);

// Оплата вперёд: подписка без пробного срока ставится после первого списания
// с кошелька членских взносов у оператора (28.11.2026).
const sub = computed(() => props.app.subscription);
const paysUpfront = computed(() => !!sub.value && !sub.value.isTrial);
const paid = computed(() => subscribed.value && !awaitsFirstPayment(sub.value));
const amount = computed(() => formatRub(sub.value?.amountPerPeriod ?? props.app.rubPerMonth));
const SUBSCRIBED = computed(() =>
  phasedStep(
    'subscribed',
    subscribed.value,
    [t('catalogApp.progress.subscribing'), t('catalogApp.progress.subscribingHint')],
    [t('catalogApp.progress.subscribed'), t('catalogApp.progress.subscribedHint')],
  ),
);
const PAYMENT = computed(() =>
  phasedStep(
    'payment',
    paid.value,
    [t('catalogApp.progress.paying'), t('catalogApp.progress.paymentHint', { amount: amount.value })],
    [t('catalogApp.progress.payment'), t('catalogApp.progress.paymentDoneHint', { amount: amount.value })],
  ),
);
// Шаг установки от оркестратора (04.12.2026): «Запуск новой версии»,
// «Проверка работы новой версии»… вместо общей подписи, пока узел его сообщает.
const installingHint = computed(() => {
  const phase = props.app.installProgress?.phase;
  return phase ? installPhaseLabel(phase) : t('catalogApp.progress.installingHint');
});
const FRONTEND = computed(() =>
  phasedStep(
    'frontend',
    frontendReady.value,
    [t('catalogApp.progress.installing'), installingHint.value],
    [t('catalogApp.progress.frontend'), t('catalogApp.progress.frontendHint')],
  ),
);
// Согласие председателя на права ядра: без него ядро не выпускает приложению
// ключ, и узел приложение не устанавливает. Шаг виден, только пока согласия нет.
const CONSENT: StepperStep = { key: 'consent', label: t('catalogApp.progress.consent'), description: t('catalogApp.progress.consentHint') };
const waitsConsent = computed(() => props.app.rightsPending && !frontendReady.value && (!paysUpfront.value || paid.value));
const isUpdate = computed(
  () => !!props.app.installedVersion && !!props.app.lastActiveVersion && props.app.installedVersion !== props.app.lastActiveVersion,
);
// Приложение без своего стола (только бэкенд и настройки в каталоге): шага
// «стол добавлен в меню» у него нет — установка кончается получением узлом (487-48).
const hasDeskStep = computed(() => !(props.app.installed && !props.app.hasDesk));
const steps = computed<StepperStep[]>(() => [
  SUBSCRIBED.value,
  ...(paysUpfront.value ? [PAYMENT.value] : []),
  ...(props.app.rightsPending && !frontendReady.value ? [CONSENT] : []),
  FRONTEND.value,
  ...(hasDeskStep.value ? [DESK.value] : []),
]);

const completedKeys = computed(() => {
  const keys: string[] = [];
  if (subscribed.value) keys.push('subscribed');
  if (paysUpfront.value && paid.value) keys.push('payment');
  if (frontendReady.value) keys.push('frontend');
  if (deskReady.value) keys.push('desk');
  return keys;
});
const activeKey = computed(() => {
  if (!subscribed.value) return 'subscribed';
  if (paysUpfront.value && !paid.value) return 'payment';
  if (waitsConsent.value) return 'consent';
  return frontendReady.value ? 'desk' : 'frontend';
});
const done = computed(() => deskReady.value);
/**
 * Установка не удалась: причина от узла. Идущая попытка важнее прежней
 * неудачи; после получения приложения узлом неудача устарела.
 */
const failure = computed(() => firstInstallFailure(props.app));
/** Узел работает над текущим шагом; согласие председателя и неудача — ожидание, не работа. */
const working = computed(() => !done.value && !waitsConsent.value && !failure.value && !deskFailure.value);

// Повтор — по праву `Apps:manage`, как «Повторить сейчас» на экране обновления.
const canManage = computed(() => desktop.hasGrant('apps', 'Apps:manage'));
const retrying = ref(false);
async function retry(): Promise<void> {
  retrying.value = true;
  try {
    await catalog.requestUpdate(props.app.packageId);
  } catch (e) {
    FailAlert(e);
  } finally {
    retrying.value = false;
  }
}

async function tick(): Promise<void> {
  if (done.value) return;
  await catalog.load();
  if (frontendReady.value) await runRemotePass(router);
}

// Ход установки и установка — сигналы ленты узла от оркестратора (487-56,
// находка С9): до 05.12.2026 витрина опрашивалась раз в 3 с.
useLiveReload([APPS_CATALOG_LIVE.installProgress, APPS_CATALOG_LIVE.installed], tick);

// Оформление подписки и первое списание ведёт провайдер на другом узле:
// сигнала в ленте кооператива о них нет, до них витрина перечитывается опросом.
const PROVIDER_POLL_MS = 5_000;
let timer: ReturnType<typeof setInterval> | null = null;
const awaitsProvider = computed(() => !subscribed.value || (paysUpfront.value && !paid.value));

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

watch(
  awaitsProvider,
  (waits) => {
    if (!waits) return stop();
    // timing: schedule — подписку и первое списание ведёт провайдер на другом узле, сигнала в ленте кооператива нет
    if (!timer) timer = setInterval(() => void tick(), PROVIDER_POLL_MS);
  },
  { immediate: true },
);

onMounted(() => void tick());
onBeforeUnmount(stop);

watch(done, (isDone) => {
  if (isDone) {
    stop();
    emit('done');
  }
});

const openDesk = () => {
  const ws = (desktop.currentDesktop?.workspaces ?? []).find(
    (w) => (w as { extension_name?: string }).extension_name === props.app.packageId,
  );
  if (!ws) return;
  desktop.selectWorkspace(ws.name);
  void desktop.goToDefaultPage(router);
};
</script>

<style scoped lang="scss">
.catalog-app-progress__bar {
  max-width: 240px;
  border-radius: var(--p-r-pill, 999px);
}
.catalog-app-progress__failure,
.catalog-app-progress__retry {
  margin-top: var(--p-4, 16px);
}
.catalog-app-progress__note {
  margin: var(--p-4, 16px) 0 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
