<script setup lang="ts">
import { BaseButton, BaseCard, BaseInput, currencySign, PageHint } from '@coopenomics/ui-kit';
import { RegistratorContract } from 'cooptypes';
import { useCooperativeStore } from 'src/entities/Cooperative';
import { useSessionStore } from 'src/entities/Session';
import { useUpdateCoop } from 'src/features/Cooperative/UpdateCoop';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { formatToAsset } from 'src/shared/lib/utils/formatToAsset';
import { ref, watch, computed } from 'vue';
import { useSystemStore } from 'src/entities/System/model';
import { env } from 'src/shared/config';
import { t, uiLocale } from 'src/shared/i18n';

const { info } = useSystemStore();
const currency = computed(() => env.CURRENCY);
/** Код токена — знаком валюты: RUB → ₽ (formatMoney в ui-kit). */
const currencyLabel = computed(() => currencySign(currency.value, uiLocale()));
const coop = useCooperativeStore();
// realtime: нет источника — форма взносов при вступлении: поля заполняются из карточки кооператива, живое перечитывание затёрло бы ввод; меняет их только этот экран.
coop.loadPublicCooperativeData(info.coopname);

const localCoop = ref({
  initial: 0,
  minimum: 0,
  org_initial: 0,
  org_minimum: 0,
});
const originalCoop = ref({ ...localCoop.value });
const saving = ref(false);

const isDirty = computed(
  () => JSON.stringify(localCoop.value) !== JSON.stringify(originalCoop.value),
);

const save = async () => {
  if (!isDirty.value || saving.value) return;
  const { updateCoop } = useUpdateCoop();
  const session = useSessionStore();

  if (coop.publicCooperativeData) {
    saving.value = true;
    try {
      await updateCoop({
        coopname: info.coopname,
        username: session.username,
        initial: formatToAsset(localCoop.value.initial, env.CURRENCY as string),
        minimum: formatToAsset(localCoop.value.minimum, env.CURRENCY as string),
        org_initial: formatToAsset(localCoop.value.org_initial, env.CURRENCY as string),
        org_minimum: formatToAsset(localCoop.value.org_minimum, env.CURRENCY as string),
        announce: coop.publicCooperativeData?.announce,
        description: coop.publicCooperativeData?.description,
      });
      await coop.loadPublicCooperativeData(info.coopname);
      originalCoop.value = { ...localCoop.value };

      SuccessAlert(t('cooperative.changeRegisterPayments.updateSuccess'));
    } catch (e: any) {
      FailAlert(`${e.message}`);
    } finally {
      saving.value = false;
    }
  } else {
    FailAlert(t('cooperative.changeRegisterPayments.updateError'));
  }
};

watch(
  () => coop.publicCooperativeData,
  (newCoop: RegistratorContract.Tables.Cooperatives.ICooperative | undefined) => {
    if (newCoop) {
      const parsed = {
        initial: parseFloat(newCoop.initial),
        minimum: parseFloat(newCoop.minimum),
        org_initial: parseFloat(newCoop.org_initial),
        org_minimum: parseFloat(newCoop.org_minimum),
      };
      localCoop.value = { ...parsed };
      originalCoop.value = { ...parsed };
    }
  },
  { immediate: true },
);
</script>

<template lang="pug">
.contributions-page
  PageHint(storage-key='chairman:initial-contributions:banner-dismissed')
    | {{ $t('cooperative.changeRegisterPayments.bannerText') }}

  .section-grid
    BaseCard.surface-card(
      :title='$t("cooperative.changeRegisterPayments.individualSectionTitle")'
      :subtitle='$t("cooperative.changeRegisterPayments.individualSectionNote")'
    )
      .surface-card__fields
        BaseInput(
          v-model='localCoop.initial'
          :label='$t("cooperative.changeRegisterPayments.initialIndividualLabel")'
          :suffix='currencyLabel'
          stack-label
        )
        BaseInput(
          v-model='localCoop.minimum'
          :label='$t("cooperative.changeRegisterPayments.minimumIndividualLabel")'
          :suffix='currencyLabel'
          stack-label
        )

    BaseCard.surface-card(
      :title='$t("cooperative.changeRegisterPayments.orgSectionTitle")'
      :subtitle='$t("cooperative.changeRegisterPayments.orgSectionNote")'
    )
      .surface-card__fields
        BaseInput(
          v-model='localCoop.org_initial'
          :label='$t("cooperative.changeRegisterPayments.initialOrgLabel")'
          :suffix='currencyLabel'
          stack-label
        )
        BaseInput(
          v-model='localCoop.org_minimum'
          :label='$t("cooperative.changeRegisterPayments.minimumOrgLabel")'
          :suffix='currencyLabel'
          stack-label
        )

  .action-row
    BaseButton(variant='primary', :loading='saving', :disabled='!isDirty', @click='save')
      template(#icon-left)
        q-icon(name='save', size='16px')
      | {{ $t('common.action.save') }}
</template>

<style scoped lang="scss">
.contributions-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);
  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.section-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--p-4);
}

@media (max-width: 900px) {
  .section-grid {
    grid-template-columns: 1fr;
  }
}

.surface-card__fields {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.action-row {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--p-2);
}
</style>
