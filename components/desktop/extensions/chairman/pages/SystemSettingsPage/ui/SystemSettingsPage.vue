<template lang="pug">
.settings-page
  //- Заголовок страницы не дублируем — он уже показан крошкой в шапке.
  PageHint(storage-key='chairman:system-settings:banner-dismissed')
    | {{ $t('chairman.systemSettingsPage.intro') }}

  BaseCard.settings-page__card
    DefaultPagesForm(
      :loading='saving'
      @submit='onSubmit'
      @success='onSuccess'
      @error='onError'
    )
</template>

<script lang="ts" setup>
import { ref, onMounted } from 'vue';
import { BaseCard, PageHint } from '@coopenomics/ui-kit';
import { useSystemStore } from 'src/entities/System/model';
import { DefaultPagesForm } from 'app/extensions/chairman/features/UpdateSettings/ui';

const saving = ref(false);
const systemStore = useSystemStore();

// realtime: нет источника на странице — сведения о кооперативе живут по ленте для всего приложения (registerSystemInfoLive), здесь только форма правки.
onMounted(async () => {
  if (!systemStore.info) {
    await systemStore.loadSystemInfo();
  }
});

const onSubmit = () => {
  saving.value = true;
};

const onSuccess = () => {
  saving.value = false;
};

const onError = (error: Error) => {
  saving.value = false;
  console.error('Ошибка сохранения настроек:', error);
};
</script>

<style scoped lang="scss">
// Канон-отступы страницы (как на прочих столах): форма занимает всю ширину
// рабочей области без боковых полей, чтобы не отличаться от соседних страниц.
.settings-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
  padding: var(--p-6);
  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}
</style>
