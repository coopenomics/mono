<template lang="pug">
div(v-show='store.isStep("SetUserData")')
    UserDataForm(
      v-model:userData='store.state.userData',
      @type-selected='onTypeSelected',
      @type-cleared='onTypeCleared'
    )
      template(#bottom='{ userDataForm, detailsShown }')
        .set-user-data__consent(v-if='isAccountTypeSelected && detailsShown')
          BaseCheckbox(
            v-model='store.state.agreements.condidential',
            block
          )
            | {{ $t('registrator.setUserData.consentPrefix') }}
            StaticPrivacyDialog(
              v-model:agree='store.state.agreements.condidential',
              :text='$t("registrator.setUserData.privacyLinkText")'
            )

        .set-user-data__actions
          BaseButton(variant='ghost', @click='store.prev()')
            template(#icon-left)
              q-icon(name='arrow_back', size='16px')
            | {{ $t('registrator.setUserData.back') }}

          BaseButton(
            variant='primary',
            :disabled='!store.state.agreements.condidential',
            @click='setData(userDataForm)'
          ) {{ $t('registrator.setUserData.submit') }}
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { UserDataForm } from 'src/shared/ui/UserDataForm/UserDataForm';
import { useRegistratorStore } from 'src/entities/Registrator';
import { StaticPrivacyDialog } from 'src/features/Agreementer/StaticPrivacyDialog';
import { BaseButton, BaseCheckbox } from '@coopenomics/ui-kit';

const store = useRegistratorStore();

// Отслеживание выбран ли тип аккаунта
const isAccountTypeSelected = ref<boolean>(
  !!store.state.userData.type &&
    store.state.userData.type !== null &&
    store.state.userData.type !== undefined,
);

// Обработчики событий от UserDataForm
const onTypeSelected = () => {
  isAccountTypeSelected.value = true;
  // Убираем асинхронный API вызов отсюда - он будет в следующем шаге
};

const onTypeCleared = () => {
  isAccountTypeSelected.value = false;
  // Сбрасываем чекбокс согласия при сбросе типа
  store.state.agreements.condidential = false;
  // Сбрасываем выбор программы
  store.state.selectedProgramKey = '';
};

const setData = (userDataForm: any) => {
  userDataForm.validate().then(async (success: boolean) => {
    if (success) {
      // Подтягиваем программы участия под выбранный тип аккаунта до перехода,
      // чтобы шаг SelectProgram знал, показываться ему или быть пропущенным.
      await store.loadAvailablePrograms();
      store.next();
    } else {
      const firstInvalid = document.querySelector(
        '.q-field--error .q-field__native',
      );
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
  });
};
</script>

<style scoped>
.set-user-data__consent {
  margin-top: var(--p-3, 12px);
}
.set-user-data__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-3, 12px);
  margin-top: var(--p-5, 20px);
}
</style>
