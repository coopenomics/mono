<template lang="pug">
.q-pa-md
  PageHint.q-mb-md(storage-key="edu:admin-connectors:banner-dismissed")
    | {{ $t('edubridge.adminConnectorsPage.hint') }}
  CardListSkeleton(v-if="firstLoad" :count="3")
  .row.q-col-gutter-md(v-else)
    .col-12.col-md-6.col-xl-4(v-for="c in items" :key="c.carrier")
      BaseCard.edu-connector(variant="default" :title="carrierLabel(c.carrier)")
        template(#actions)
          BaseBadge(:variant="stateOf(c).variant") {{ stateOf(c).label }}
        DataRow(v-if="c.credential_fields.length" :label="$t('edubridge.adminConnectorsPage.credentialsLabel')" :value="c.configured ? $t('edubridge.adminConnectorsPage.credentialsSet') : $t('edubridge.adminConnectorsPage.credentialsNotSet')")
        //- Площадка без ключей проверяться не может — строки проверки нет до ввода ключей
        DataRow(v-if="!needsKeys(c)" :label="$t('edubridge.adminConnectorsPage.lastCheckLabel')" :value="c.last_check_at ? formatDateTime(c.last_check_at) : '______'")
        DataRow(v-if="c.last_check_message" :label="$t('edubridge.adminConnectorsPage.lastCheckResultLabel')" :value="c.last_check_message")
        //- Площадка без ключей: единственное действие — задать ключи. Включать,
        //- выключать и проверять нечего, пока площадка не настроена
        //- (замечание владельца 24.11.2026)
        .edu-connector__actions
          BaseButton(v-if="c.credential_fields.length" :variant="needsKeys(c) ? 'primary' : 'secondary'" size="sm" @click="openCredentials(c)") {{ c.configured ? $t('edubridge.adminConnectorsPage.editCredentialsButton') : $t('edubridge.adminConnectorsPage.setCredentialsButton') }}
          template(v-if="!needsKeys(c)")
            BaseButton(variant="secondary" size="sm" :loading="busy === c.carrier + ':toggle'" @click="toggle(c)") {{ c.enabled ? $t('edubridge.adminConnectorsPage.disableButton') : $t('edubridge.adminConnectorsPage.enableButton') }}
            BaseButton(variant="secondary" size="sm" :loading="busy === c.carrier" @click="check(c)") {{ $t('edubridge.adminConnectorsPage.checkButton') }}

  BaseDialog(v-model="credentialsOpen" :title="editing ? $t(`edubridge.adminConnectorsPage.credentialsDialogTitleFor`, { carrier: carrierLabel(editing.carrier) }) : $t('edubridge.adminConnectorsPage.credentialsDialogTitle')" size="lg")
    BaseForm(v-if="editing" :loading="savingCredentials" @submit="saveCredentials")
      //- Подсказка поля занимает до двух строк: поля разнесены, чтобы она не налезала на соседнее.
      .edu-connectors__fields
        BaseInput(
          v-for="f in editing.credential_fields"
          :key="f.key"
          v-model="credentialValues[f.key]"
          :label="f.label"
          :type="f.secret ? 'password' : 'text'"
          :hint="f.is_set ? (f.note ? $t('edubridge.adminConnectorsPage.credentialKeepHintWithNote', { note: f.note }) : $t('edubridge.adminConnectorsPage.credentialKeepHint')) : (f.note ?? undefined)"
          :required="!f.is_set"
          mono
        )
      template(#footer)
        .row.justify-end.q-gutter-sm
          BaseButton(variant="ghost" type="button" :disabled="savingCredentials" @click="credentialsOpen = false") {{ $t('edubridge.adminConnectorsPage.cancel') }}
          BaseButton(variant="primary" type="submit" :loading="savingCredentials") {{ $t('edubridge.adminConnectorsPage.saveAndCheckSubmit') }}
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { asDateInput } from 'src/shared/lib/utils';
import { useFirstLoad } from 'src/shared/lib/composables';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { BaseBadge, BaseButton, BaseCard, BaseDialog, BaseForm, BaseInput, CardListSkeleton } from '@coopenomics/ui-kit';
import { DataRow, PageHint } from 'src/shared/ui/domain';
import { CARRIER_LABELS, HIDDEN_CARRIERS } from '../../entities/Course';
import { HEALTH_LABELS, checkConnector, fetchConnectors, setConnectorCredentials, setConnectorEnabled, type IConnector } from '../../entities/Admin';
import { useLiveReload } from 'src/shared/lib/realtime';
import { EduLive } from '../../shared/lib/live';
import { t } from '../../i18n';

/**
 * Площадки: карточка на носитель — состояние в шапке, свойства строками,
 * действия в подвале. Ключи задаются здесь же (только владелец), уходят на
 * бэкенд и обратно не приходят — форма знает лишь, задано ли поле. Настроенная,
 * но ни разу не проверенная площадка проверяется при открытии страницы сама.
 */
const items = ref<IConnector[]>([]);
// Признак включён с самого начала: до конца первой загрузки на экране каркас, а не «пусто».
const loading = ref(true);
const firstLoad = useFirstLoad(loading);
const busy = ref<string | null>(null);
const credentialsOpen = ref(false);
const editing = ref<IConnector | null>(null);
const credentialValues = ref<Record<string, string>>({});
const savingCredentials = ref(false);

const carrierLabel = (c: string) => CARRIER_LABELS[c] ?? c;
const formatDateTime = (v: unknown) => {
  const input = asDateInput(v);
  return input ? new Date(input).toLocaleString('ru-RU') : '______';
};
/** Площадка работает по ключам, а ключи не заданы */
function needsKeys(c: IConnector): boolean {
  return c.credential_fields.length > 0 && !c.configured;
}
function stateOf(c: IConnector): { label: string; variant: 'pos' | 'neg' | 'warn' | 'neutral' } {
  if (needsKeys(c)) return { label: t('edubridge.adminConnectorsPage.state.notConfigured'), variant: 'warn' };
  if (!c.enabled) return { label: t('edubridge.adminConnectorsPage.state.disabled'), variant: 'neutral' };
  return HEALTH_LABELS[c.health] ?? { label: c.health, variant: 'neutral' };
}

function replace(c: IConnector): void {
  items.value = items.value.map((x) => (x.carrier === c.carrier ? c : x));
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    // Площадки скрытых направлений курса не показываются: курсов на них не создать.
    items.value = (await fetchConnectors()).filter((c) => !HIDDEN_CARRIERS.includes(c.carrier as Zeus.EduAccessCarrier));
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
  // Ключи есть, а проверки ещё не было — проверяем сразу, чтобы состояние не висело «не проверялась».
  for (const c of items.value) {
    if (c.enabled && c.configured && c.health === Zeus.EduConnectorHealth.UNKNOWN) void check(c);
  }
}
async function check(c: IConnector): Promise<void> {
  busy.value = c.carrier;
  try {
    replace(await checkConnector(c.carrier));
  } catch (e) {
    FailAlert(e);
  } finally {
    busy.value = null;
  }
}
async function toggle(c: IConnector): Promise<void> {
  busy.value = `${c.carrier}:toggle`;
  try {
    replace(await setConnectorEnabled(c.carrier, !c.enabled));
  } catch (e) {
    FailAlert(e);
  } finally {
    busy.value = null;
  }
}
function openCredentials(c: IConnector): void {
  editing.value = c;
  credentialValues.value = Object.fromEntries(c.credential_fields.map((f) => [f.key, '']));
  credentialsOpen.value = true;
}
async function saveCredentials(): Promise<void> {
  if (!editing.value) return;
  savingCredentials.value = true;
  try {
    const values = Object.entries(credentialValues.value).map(([key, value]) => ({ key, value }));
    const saved = await setConnectorCredentials(editing.value.carrier, values);
    replace(saved);
    credentialsOpen.value = false;
    SuccessAlert(t('edubridge.adminConnectorsPage.credentialsSaved'));
    if (saved.configured) await check(saved);
  } catch (e) {
    FailAlert(e);
  } finally {
    savingCredentials.value = false;
  }
}
// Живое обновление: данные меняются в цепи и на столах других участников.
useLiveReload([EduLive.connectors, EduLive.courses], load);

onMounted(load);
</script>

<style scoped>
.edu-connectors__fields {
  display: flex;
  flex-direction: column;
  gap: var(--p-6);
  margin-bottom: var(--p-5);
}
.edu-connector {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.edu-connector :deep(.base-card__body) {
  display: flex;
  flex-direction: column;
  flex: 1;
}
.edu-connector__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--p-2);
  margin-top: auto;
  padding-top: var(--p-4);
}
</style>
