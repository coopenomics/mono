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
  p.catalog-app-progress__note(v-if='!done') {{ waitsConsent ? $t('catalogApp.progress.noteConsent') : $t('catalogApp.progress.note') }}
  template(v-if='done', #footer)
    BaseButton(variant='primary', type='button', @click='openDesk') {{ $t('catalogApp.progress.openDesk') }}
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, toRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { VerticalStepper, type StepperStep } from 'src/shared/ui/domain';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { type CatalogApp, awaitsFirstPayment, isLiveSubscription, useCatalogAppStore } from 'src/entities/CatalogApp';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { t } from 'src/shared/i18n';
import { formatRub, installPhaseLabel } from '../lib/presentation';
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
const { deskReady } = useCatalogAppDesk(toRef(props, 'app'));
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
/** Узел работает над текущим шагом; согласие председателя — ожидание, не работа. */
const working = computed(() => !done.value && !waitsConsent.value);

// Узел ставит приложение сам, лента цепи кооператива об этом не сообщает:
// пока установка идёт, витрина перечитывается и стол подхватывается опросом.
// timing: schedule — фронт пакета ставит оркестратор кооператива, лента цепи кооператива об установке не сообщает
const POLL_MS = 3_000;
let timer: ReturnType<typeof setInterval> | null = null;

async function tick(): Promise<void> {
  if (done.value) return;
  await catalog.load();
  if (frontendReady.value) await runRemotePass(router);
}

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

// realtime: нет источника — фронт пакета ставит оркестратор кооператива, лента цепи кооператива об установке не сообщает; страница опрашивает витрину узла.
onMounted(() => {
  void tick();
  // timing: schedule — фронт пакета ставит оркестратор кооператива, лента цепи кооператива об установке не сообщает
  timer = setInterval(() => void tick(), POLL_MS);
});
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
  desktop.goToDefaultPage(router);
};
</script>

<style scoped lang="scss">
.catalog-app-progress__bar {
  max-width: 240px;
  border-radius: var(--p-r-pill, 999px);
}
.catalog-app-progress__note {
  margin: var(--p-4, 16px) 0 0;
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}
</style>
