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

const save = async () => {
  const { updateCoop } = useUpdateCoop();
  const session = useSessionStore();

  if (coop.publicCooperativeData) {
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

      SuccessAlert(t('cooperative.changeRegisterPayments.updateSuccess'));
    } catch (e: any) {
      FailAlert(`${e.message}`);
    }
  } else {
    FailAlert(t('cooperative.changeRegisterPayments.updateError'));
  }
};

watch(
  () => coop.publicCooperativeData,
  (newCoop: RegistratorContract.Tables.Cooperatives.ICooperative | undefined) => {
    if (newCoop) {
      localCoop.value = {
        initial: parseFloat(newCoop.initial),
        minimum: parseFloat(newCoop.minimum),
        org_initial: parseFloat(newCoop.org_initial),
        org_minimum: parseFloat(newCoop.org_minimum),
      };
    }
  },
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
    BaseButton(variant='primary', @click='save')
      template(#icon-left)
        q-icon(name='save', size='18px')
      | {{ $t('common.action.save') }}
</template>

<style scoped lang="scss">
.contributions-page {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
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
