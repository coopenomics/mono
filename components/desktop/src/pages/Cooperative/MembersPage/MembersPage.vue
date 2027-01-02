<template lang="pug">
.members-page
  PageHint(storage-key='chairman:members:banner-dismissed')
    | {{ $t('cooperative.membersPage.hint') }}

  CooperativeMembers
</template>

<script lang="ts" setup>
import { onMounted } from 'vue';
import { PageHint } from '@coopenomics/ui-kit';
import { useHeaderActions } from 'src/shared/hooks';
import { AddMemberButton } from 'src/features/Cooperative/UpdateBoard';
import { CooperativeMembers } from 'src/widgets/Cooperative/Members';

const { registerAction } = useHeaderActions();

onMounted(() => {
  registerAction({
    id: 'add-board-member',
    component: AddMemberButton,
    order: 1,
  });
});
</script>

<style scoped lang="scss">
.members-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}
</style>
