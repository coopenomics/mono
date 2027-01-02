<template lang="pug">
.vars-page
  //- Заголовок страницы показан крошкой в шапке, здесь — только пояснение.
  PageHint(storage-key='chairman:cooperative-vars:banner-dismissed')
    | {{ $t('cooperativeVars.pageIntro') }}

  //- Каркас загрузки — пока имя кооператива не получено.
  BaseCard(v-if='!form')
    .vars-page__skeleton
      q-skeleton(type='text' width='220px' height='22px')
      q-skeleton(type='QInput' v-for='n in 5' :key='`skel-${n}`')
  template(v-else)
    CooperativeVarsFields(v-model='form', extended, :show-errors='showErrors')

  .vars-page__actions(v-if='form')
    BaseButton(variant='primary', :loading='saving', @click='save')
      template(#icon-left)
        q-icon(name='save', size='16px')
      | {{ $t('cooperativeVars.saveLabel') }}
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { useSystemStore } from 'src/entities/System/model';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { BaseButton, BaseCard, PageHint } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';
import {
  CooperativeVarsFields,
  hasMissingRequired,
  toVarsForm,
  useEditCooperativeVars,
  type ICooperativeVarsInput,
} from 'src/features/Cooperative/EditVars';

// Все параметры кооператива, которые фабрика подставляет в документы, —
// председатель видит и правит их здесь (до 20.10.2026 их задавал только мастер
// установки, а после него поправить было нечем).
const systemStore = useSystemStore();
const { save: saveVars } = useEditCooperativeVars();

const coopname = computed(() => systemStore.info?.coopname);
const fromStore = (name: string) => toVarsForm(systemStore.info?.vars as Record<string, any> | undefined, name);
const form = ref<ICooperativeVarsInput | null>(coopname.value ? fromStore(coopname.value) : null);
const saved = ref(JSON.stringify(form.value));
const isDirty = computed(() => JSON.stringify(form.value) !== saved.value);
const saving = ref(false);
const showErrors = ref(false);

// realtime: нет источника на странице — сведения о кооперативе живут по ленте для всего приложения (registerSystemInfoLive). Пришли новые параметры, а на странице правок нет — показываем их; идёт правка — не трогаем.
watch(
  [() => systemStore.info?.vars, coopname],
  () => {
    if (!coopname.value || isDirty.value || saving.value) return;
    form.value = fromStore(coopname.value);
    saved.value = JSON.stringify(form.value);
  },
  { deep: true },
);

const save = async () => {
  if (!form.value || !coopname.value) return;
  if (hasMissingRequired(form.value)) {
    showErrors.value = true;
    FailAlert(t('cooperativeVars.requiredMissing'));
    return;
  }
  saving.value = true;
  try {
    await saveVars(form.value);
    form.value = fromStore(coopname.value);
    saved.value = JSON.stringify(form.value);
    showErrors.value = false;
    SuccessAlert(t('cooperativeVars.savedMessage'));
  } catch (e) {
    FailAlert(e);
  } finally {
    saving.value = false;
  }
};
</script>

<style scoped lang="scss">
.vars-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);
  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}
.vars-page__skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
.vars-page__actions {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  justify-content: flex-end;
  padding: var(--p-3) 0;
  background: var(--p-canvas);
  border-top: 1px solid var(--p-line);
}
</style>
