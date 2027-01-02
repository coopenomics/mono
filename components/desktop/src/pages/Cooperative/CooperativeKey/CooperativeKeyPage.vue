<template lang="pug">
//- Ключ установки (разрешение platform) — им узел подписывает операции
//- кооператива. Выпускают его на странице «Подключение» у ВОСХОДа; после
//- перевыпуска прежний ключ сразу перестаёт действовать, и новый вводится здесь.
.key-page
  PageHint(storage-key='chairman:cooperative-key:banner-dismissed')
    | {{ $t('cooperative.cooperativeKeyPage.banner') }}

  BaseCard(
    :title="$t('cooperative.cooperativeKeyPage.sectionTitle')"
    :subtitle="$t('cooperative.cooperativeKeyPage.sectionNote')"
  )
    BaseInput(
      v-model="privateKey"
      :label="$t('cooperative.cooperativeKeyPage.keyLabel')"
      type="password"
      :hint="$t('cooperative.cooperativeKeyPage.keyHint')"
      :disable="loading"
      mono
    )
    .key-page__actions
      BaseButton(
        variant="primary"
        type="button"
        :loading="loading"
        :disabled="!privateKey.trim()"
        @click="updateKey"
      )
        template(#icon-left)
          q-icon(name="save" size="16px")
        | {{ $t('cooperative.cooperativeKeyPage.submitLabel') }}
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton, BaseCard, BaseInput, PageHint } from '@coopenomics/ui-kit';
import { useSetCooperativeKey } from 'src/features/System/SetCooperativeKey';
import { SuccessAlert, FailAlert, extractGraphQLErrorMessages } from 'src/shared/api';
import { t } from 'src/shared/i18n';

const { setCooperativeKey } = useSetCooperativeKey();

const privateKey = ref('');
const loading = ref(false);

const updateKey = async () => {
  if (!privateKey.value.trim()) {
    FailAlert(t('cooperative.cooperativeKeyPage.invalidKeyError'));
    return;
  }

  try {
    loading.value = true;
    await setCooperativeKey(privateKey.value.trim());
    privateKey.value = '';
    SuccessAlert(t('cooperative.cooperativeKeyPage.updateSuccess'));
  } catch (error: any) {
    FailAlert(t('cooperative.cooperativeKeyPage.updateError', { message: extractGraphQLErrorMessages(error) }));
  } finally {
    loading.value = false;
  }
};
</script>

<style scoped lang="scss">
.key-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.key-page__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--p-2);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}
</style>
