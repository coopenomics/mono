<template lang="pug">
.contacts-page
  PageHint(storage-key='chairman:change-contacts:banner-dismissed')
    | {{ $t('cooperative.changeContacts.bannerLine1') }}
    | {{ $t('cooperative.changeContacts.bannerLine2') }}
    | {{ $t('cooperative.changeContacts.bannerLine3') }}

  BaseCard(
    :title='$t("cooperative.changeContacts.sectionTitle")'
    :subtitle='$t("cooperative.changeContacts.sectionNote")'
  )
    .contacts-card__fields
      BaseInput(
        v-model="phone"
        :label="$t('cooperative.changeContacts.phoneLabel')"
        type="tel"
      )
      BaseInput(
        v-model="email"
        :label="$t('cooperative.changeContacts.emailLabel')"
        type="email"
      )

    .action-row
      BaseButton(variant='primary' :loading='saving' :disabled='!isDirty' @click='update')
        template(#icon-left)
          q-icon(name='save', size='16px')
        | {{ $t('cooperative.changeContacts.submitLabel') }}
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { RegistratorContract } from 'cooptypes';
import { BaseButton, BaseCard, BaseInput, PageHint } from '@coopenomics/ui-kit';
import { liveTable, useLiveReload } from 'src/shared/lib/realtime';
import { useUpdateMeta } from 'src/features/User/UpdateMeta';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSystemStore } from 'src/entities/System/model';
import { useCooperativeStore } from 'src/entities/Cooperative';
import { t } from 'src/shared/i18n';

const { info } = useSystemStore();
const coop = useCooperativeStore();
const phone = ref<string>('');
const email = ref<string>('');
const originalPhone = ref<string>('');
const originalEmail = ref<string>('');
const saving = ref(false);

const isDirty = computed(
  () => phone.value !== originalPhone.value || email.value !== originalEmail.value,
);

watch(
  () => info.contacts,
  (newValue) => {
    if (newValue) {
      phone.value = newValue.phone;
      email.value = newValue.email;
      originalPhone.value = newValue.phone;
      originalEmail.value = newValue.email;
    }
  },
  { immediate: true },
);

coop.loadPublicCooperativeData(info.coopname);

// Карточка кооператива в реестре сети живёт по ленте; поля формы берутся из
// сведений о кооперативе и перечитыванием не затираются.
useLiveReload([liveTable(RegistratorContract, RegistratorContract.Tables.Cooperatives)], () => coop.loadPublicCooperativeData(info.coopname));

const update = async () => {
  if (!isDirty.value || saving.value) return;
  const { updateMeta } = useUpdateMeta();

  saving.value = true;
  try {
    await updateMeta(info.coopname, {
      phone: phone.value || '',
      email: email.value || '',
    });
    originalPhone.value = phone.value;
    originalEmail.value = email.value;

    SuccessAlert(t('cooperative.changeContacts.updateSuccess'));
  } catch (e: any) {
    FailAlert(t('cooperative.changeContacts.updateError', { message: e.message }));
  } finally {
    saving.value = false;
  }
};
</script>

<style scoped lang="scss">
.contacts-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
  padding: var(--p-6, 24px);
  @media (max-width: 768px) {
    padding: var(--p-4, 16px);
  }
}

.contacts-card__fields {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.action-row {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--p-2, 8px);
  padding-top: var(--p-3, 12px);
  border-top: 1px solid var(--p-line);
}
</style>
