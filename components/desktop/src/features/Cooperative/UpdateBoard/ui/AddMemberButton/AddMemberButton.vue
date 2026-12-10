<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  @click='showDialog = true'
)
  template(#icon-left)
    q-icon(name='person_add', size='18px')
  | {{ $t('cooperative.addMemberButton.triggerLabel') }}

AddMemberDialog(
  v-model='showDialog',
  :loading='loading',
  @add='addMember'
)
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import {
  AddMemberDialog,
  useUpdateBoard,
} from 'src/features/Cooperative/UpdateBoard';
import { readBlockchain, SuccessAlert, FailAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';

const showDialog = ref(false);
const loading = ref(false);
const systemStore = useSystemStore();

const addMember = async (username: string) => {
  loading.value = true;

  try {
    const verified = await verify(username);

    if (!verified) {
      FailAlert(t('cooperative.addMemberButton.usernameNotFoundError'));
      return;
    }

    const membersForSend = (systemStore.info.board_members || []).map(
      (member) => ({
        username: member.username,
        position_title: member.is_chairman ? t('cooperative.addMemberButton.chairmanTitle') : t('cooperative.addMemberButton.memberTitle'),
        position: member.is_chairman ? 'chairman' : 'member',
        is_voting: true,
      }),
    );

    membersForSend.push({
      username,
      position_title: t('cooperative.addMemberButton.memberTitle'),
      position: 'member',
      is_voting: true,
    });

    await updateBoard(membersForSend);
    showDialog.value = false;
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
};

const verify = async (username: string) => {
  try {
    await readBlockchain.v1.chain.get_account(username);
    return true;
  } catch {
    return false;
  }
};

const updateBoard = async (members: any[]) => {
  try {
    const coop = useUpdateBoard();

    await coop.updateBoard({
      coopname: systemStore.info.coopname,
      username: useSessionStore().username,
      board_id: 0,
      members,
      name: t('cooperative.addMemberButton.boardName'),
      description: t('cooperative.addMemberButton.boardDescription'),
    });

    // Ответ приходит, когда состав уже записан в цепь: сведения о кооперативе
    // перечитываем сразу, остальные столы получат его по ленте изменений.
    SuccessAlert(t('cooperative.addMemberButton.updatedSuccess'));
    await systemStore.loadSystemInfo();
  } catch (e) {
    await systemStore.loadSystemInfo();
    throw e;
  }
};
</script>

