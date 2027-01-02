<template lang="pug">
BaseTable(
  v-if='firstLoad || members.length'
  :columns='columns'
  :rows='members'
  row-key='username'
  :loading='firstLoad'
  min-width='600px'
)
  template(#cell-member='{ row }')
    IdentityCell(
      :account-name='row.username'
      :full-name='memberFullName(row)'
    )
  template(#cell-position='{ row }')
    BaseBadge(:variant='row.is_chairman ? "info" : "neutral"')
      | {{ row.is_chairman ? $t('cooperative.members.chairmanBadge') : $t('cooperative.members.memberBadge') }}
  template(#cell-actions='{ row }')
    BaseButton(
      variant='danger'
      size='sm'
      :loading='Boolean(loadingMembers[row.username])'
      @click='removeMember(row)'
    ) {{ $t('cooperative.members.removeLabel') }}

EmptyState(
  v-else
  :title='$t("cooperative.members.emptyTitle")'
  :body='$t("cooperative.members.emptyBody")'
)
  template(#icon)
    q-icon(name='groups' size='44px')
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { BaseBadge, BaseButton, BaseTable, EmptyState, type BaseTableColumn } from '@coopenomics/ui-kit';
import { IdentityCell } from 'src/shared/ui/domain';
import { SuccessAlert, FailAlert } from 'src/shared/api';
import { useSessionStore } from 'src/entities/Session';
import { useUpdateBoard } from 'src/features/Cooperative/UpdateBoard';
import { useSystemStore } from 'src/entities/System/model';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { t } from 'src/shared/i18n';

interface BoardMemberRow {
  username: string;
  is_chairman: boolean;
  last_name?: string;
  first_name?: string;
  middle_name?: string;
}

const systemStore = useSystemStore();
const { confirm } = useConfirm();

const loading = ref(true);
const firstLoad = useFirstLoad(loading);
const loadingMembers = ref<Record<string, boolean>>({});

const members = computed<BoardMemberRow[]>(() => (systemStore.info.board_members || []) as BoardMemberRow[]);

const columns: BaseTableColumn<BoardMemberRow>[] = [
  { key: 'member', label: t('cooperative.members.column.member') },
  { key: 'position', label: t('cooperative.members.column.position'), width: '210px', nowrap: true },
  { key: 'actions', label: t('cooperative.members.column.actions'), width: '130px', align: 'right', nowrap: true },
];

function memberFullName(row: BoardMemberRow): string | null {
  const full = [row.last_name, row.first_name, row.middle_name].filter(Boolean).join(' ').trim();
  return full || null;
}

const loadMembers = async () => {
  try {
    await systemStore.loadSystemInfo();
  } finally {
    loading.value = false;
  }
};

// realtime: нет источника в виджете — состав совета приходит в сведениях о кооперативе, они живут по ленте для всего приложения (registerSystemInfoLive, soviet::boards).
onMounted(() => {
  void loadMembers();
});

const removeMember = async (member: BoardMemberRow) => {
  const displayName = memberFullName(member) || member.username;
  const approved = await confirm({
    title: t('cooperative.members.removeConfirmTitle'),
    message: t('cooperative.members.removeConfirmMessage', { name: displayName }),
    confirmLabel: t('cooperative.members.removeLabel'),
    danger: true,
  });
  if (!approved) return;

  const membersForSend = members.value
    .filter((el) => el.username !== member.username)
    .map((el) => ({
      username: el.username,
      position_title: el.is_chairman ? t('cooperative.members.chairmanBadge') : t('cooperative.members.memberBadge'),
      position: el.is_chairman ? 'chairman' : 'member',
      is_voting: true,
    }));

  loadingMembers.value[member.username] = true;
  try {
    await updateBoard(membersForSend, member.username);
  } catch {
    // ошибка уже показана через FailAlert
  } finally {
    loadingMembers.value[member.username] = false;
  }
};

const updateBoard = async (newMembers: any, removedUsername: string) => {
  try {
    const coop = useUpdateBoard();

    await coop.updateBoard({
      coopname: systemStore.info.coopname,
      username: useSessionStore().username,
      board_id: 0,
      members: newMembers,
      name: t('cooperative.members.boardName'),
      description: t('cooperative.members.boardDescription'),
    });

    if (systemStore.info.board_members) {
      systemStore.info.board_members = systemStore.info.board_members.filter(
        (item: any) => item.username !== removedUsername,
      );
    }

    SuccessAlert(t('cooperative.members.removeSuccess'));
  } catch (e: any) {
    FailAlert(e);
    await systemStore.loadSystemInfo();
  }
};
</script>
