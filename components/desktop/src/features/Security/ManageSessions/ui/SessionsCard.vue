<template lang="pug">
BaseCard(
  :title='$t("security.sessionsCard.title")',
  :subtitle='$t("security.sessionsCard.subtitle")'
)
  //- Скелетон первой загрузки (без спиннера-оверлея — канон).
  .sessions__skel(v-if='loading && !sessions.length')
    q-skeleton(v-for='n in 2', :key='n', type='rect', height='48px')

  template(v-else)
    .sessions(v-if='sessions.length')
      .session-row(v-for='s in sessions', :key='s.id')
        .session-row__ico-tile
          q-icon(:name='deviceIcon(s.device)', size='18px')
        .session-row__info
          .session-row__head
            span.session-row__device {{ deviceLabel(s.device) }}
            BaseBadge(v-if='s.current', variant='pos') {{ $t('security.sessionsCard.currentBadge') }}
          .session-row__meta {{ metaLine(s) }}
        BaseButton(
          v-if='!s.current',
          variant='secondary',
          size='sm',
          :loading='busyId === s.id',
          @click='onRevoke(s.id)'
        ) {{ $t('security.sessionsCard.revoke') }}

      //- Массовое завершение — только если есть что завершать кроме текущей.
      .sessions__foot(v-if='hasOthers')
        BaseButton(
          variant='danger',
          size='sm',
          :loading='revokingAll',
          @click='confirmAll = true'
        )
          template(#icon-left)
            q-icon(name='logout', size='16px')
          | {{ $t('security.sessionsCard.revokeAllOthers') }}

    EmptyState(
      v-else,
      :title='$t("security.sessionsCard.emptyTitle")',
      :body='$t("security.sessionsCard.emptyBody")'
    )
      template(#icon)
        q-icon(name='devices', size='32px')

  BaseDialog(
    v-model='confirmAll',
    :title='$t("security.sessionsCard.confirmRevokeAllTitle")',
    size='sm'
  )
    p.sessions__confirm {{ $t('security.sessionsCard.confirmRevokeAllBody') }}
    template(#footer)
      BaseButton(variant='secondary', @click='confirmAll = false') {{ $t('common.action.cancel') }}
      BaseButton(variant='danger', :loading='revokingAll', @click='onRevokeAll') {{ $t('security.sessionsCard.revokeAllSubmit') }}
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { BaseBadge, BaseButton, BaseCard, BaseDialog, EmptyState } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { formatToFromNow } from 'src/shared/lib/utils/dates/formatToFromNow';
import { type IAccountSession, useManageSessions } from '../model';
import { t } from 'src/shared/i18n';

const { sessions, loading, load, revoke, revokeAllOthers } = useManageSessions();

const busyId = ref('');
const revokingAll = ref(false);
const confirmAll = ref(false);

const hasOthers = computed(() => sessions.value.some((s) => !s.current));

// realtime: нет источника — сессии это ключи обновления входа: они переписываются при каждом обновлении ключа, сигнал по ним шёл бы непрерывно; экран перечитывает список после каждого своего действия.
onMounted(() => {
  void load();
});

/** Человекочитаемое имя устройства из User-Agent (грубый разбор, без библиотек). */
function deviceLabel(ua: string): string {
  if (!ua || ua === 'unknown') return t('security.sessionsCard.unknownDevice');
  const os = /Windows/i.test(ua)
    ? 'Windows'
    : /Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad|iOS/i.test(ua)
        ? 'iOS'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : '';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : t('security.sessionsCard.browserLabel');
  return [browser, os].filter(Boolean).join(' · ') || t('security.sessionsCard.deviceLabel');
}

function deviceIcon(ua: string): string {
  if (/Android|iPhone|Mobile/i.test(ua)) return 'smartphone';
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  return 'computer';
}

function metaLine(s: IAccountSession): string {
  const parts: string[] = [];
  if (s.ip && s.ip !== 'unknown') parts.push(s.ip);
  if (s.last_seen_at) parts.push(t('security.sessionsCard.lastSeen', { fromNow: formatToFromNow(s.last_seen_at) }));
  return parts.join(' · ') || t('security.sessionsCard.noData');
}

async function onRevoke(sessionId: string): Promise<void> {
  busyId.value = sessionId;
  try {
    await revoke(sessionId);
    SuccessAlert(t('security.sessionsCard.revokedOne'));
  } catch (e) {
    FailAlert(e);
  } finally {
    busyId.value = '';
  }
}

async function onRevokeAll(): Promise<void> {
  revokingAll.value = true;
  try {
    const revoked = await revokeAllOthers();
    SuccessAlert(t('security.sessionsCard.revokedCount', { count: revoked }));
    confirmAll.value = false;
  } catch (e) {
    FailAlert(e);
  } finally {
    revokingAll.value = false;
  }
}
</script>

<style scoped>
.sessions {
  display: flex;
  flex-direction: column;
}
.session-row {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  padding: var(--p-3) 0;
  border-bottom: 1px solid var(--p-line);
}
.session-row:first-child {
  padding-top: 0;
}
.session-row:last-of-type {
  border-bottom: none;
  padding-bottom: 0;
}
.session-row__ico-tile {
  width: 36px;
  height: 36px;
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  color: var(--p-ink-2);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.session-row__info {
  flex: 1;
  min-width: 0;
}
.session-row__head {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex-wrap: wrap;
}
.session-row__device {
  font-weight: 500;
  color: var(--p-ink);
}
.session-row__meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}
.sessions__foot {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--p-4);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}
.sessions__confirm {
  color: var(--p-ink-2);
  margin: 0;
}
.sessions__skel {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
</style>
