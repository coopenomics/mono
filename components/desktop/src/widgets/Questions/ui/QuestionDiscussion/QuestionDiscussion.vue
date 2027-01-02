<template lang="pug">
.question-discussion
  //- Каркас загрузки до первого ответа сервера (useFirstLoad: без мерцания на фоновых обновлениях)
  .question-discussion__skeleton(v-if='firstLoad')
    span.skel.question-discussion__skel-row(v-for='i in 2', :key='i')

  template(v-else)
    .question-discussion__load-earlier(v-if='hasEarlierPages')
      BaseButton(
        variant='ghost',
        size='sm',
        :loading='loadingEarlier',
        @click='loadEarlier'
      ) {{ $t('questions.discussion.loadEarlier') }}

    p.question-discussion__empty(v-if='!comments.length')
      | {{ $t('questions.discussion.emptyInline') }}

    .question-discussion__list(v-else, ref='listEl')
      .question-discussion__item(
        v-for='comment in comments',
        :key='comment.id',
        :class='{ "question-discussion__item--own": isOwnComment(comment) }'
      )
        .question-discussion__avatar
          Avatar(size='sm', :name='comment.author_name')

        .question-discussion__content
          .question-discussion__meta
            .question-discussion__meta-main
              span.question-discussion__author {{ comment.author_name }}
              span.question-discussion__role(v-if='isChairmanRole(comment.author_role)')
                | {{ $t('questions.discussion.chairmanRole') }}
              span.question-discussion__time
                | {{ formatRelativeDate(comment.created_at) }}
                q-tooltip {{ formatFullDate(comment.created_at) }}
              span.question-discussion__edited(v-if='comment.edited_at')
                | ({{ $t('questions.discussion.editedLabel') }})

            .question-discussion__item-actions(v-if='isOwnComment(comment) && editingId !== comment.id')
              BaseButton(
                variant='ghost',
                size='sm',
                icon-only,
                :aria-label='$t("questions.discussion.actionsAriaLabel")'
              )
                template(#icon-left)
                  q-icon(name='more_vert', size='16px')
                template(#menu)
                  q-menu(auto-close)
                    q-list(dense)
                      q-item(clickable, @click='startEdit(comment)')
                        q-item-section {{ $t('questions.discussion.editAction') }}
                      q-item(clickable, @click='removeComment(comment)')
                        q-item-section.text-negative {{ $t('questions.discussion.deleteAction') }}

          //- Inline-редактирование собственного сообщения
          .question-discussion__edit-box(v-if='editingId === comment.id')
            BaseInput(
              v-model='editDraft',
              type='textarea',
              autogrow,
              hide-bottom-space,
              :rows='2',
              autofocus,
              @keydown='onEditKeydown'
            )
            .question-discussion__edit-actions
              BaseButton(variant='ghost', size='sm', @click='cancelEdit') {{ $t('questions.discussion.cancel') }}
              BaseButton(
                variant='secondary',
                size='sm',
                :loading='savingEdit',
                :disabled='!editDraft.trim()',
                @click='saveEdit'
              ) {{ $t('questions.discussion.saveAction') }}

          //- Безопасный рендеринг текста с подсветкой @упоминаний (без v-html)
          .question-discussion__body(v-else)
            template(v-for='(seg, idx) in bodySegmentsOf(comment.body)', :key='idx')
              span.question-discussion__mention(v-if='seg.type === "mention"') @{{ seg.displayName }}
              template(v-else) {{ seg.value }}

    //- Форма ввода нового сообщения с автодополнением @упоминаний (вторичное действие — не спорит с «Утвердить»)
    .question-discussion__composer(ref='composerEl')
      .question-discussion__mentions-popup(
        v-if='activeMention && filteredMembers.length',
        role='listbox'
      )
        button.question-discussion__mention-option(
          v-for='(member, index) in filteredMembers',
          :key='member.username',
          type='button',
          role='option',
          :aria-selected='index === mentionIndex',
          :class='{ "question-discussion__mention-option--active": index === mentionIndex }',
          @mousedown.prevent='selectMention(member)'
        )
          Avatar(size='xs', :name='member.display_name')
          .question-discussion__mention-info
            span.question-discussion__mention-name {{ member.display_name }}
            span.question-discussion__mention-user @{{ member.username }}
          span.question-discussion__mention-role(v-if='isChairmanRole(member.role)')
            | {{ $t('questions.discussion.chairmanRole') }}

      BaseInput(
        v-model='draft',
        type='textarea',
        autogrow,
        hide-bottom-space,
        :rows='2',
        :placeholder='$t("questions.discussion.inputPlaceholder")',
        @update:model-value='onDraftChanged',
        @keydown='onComposerKeydown',
        @keyup='syncMentionQuery',
        @click='syncMentionQuery'
      )

      .question-discussion__composer-bar
        .question-discussion__composer-left
          BaseButton(
            variant='ghost',
            size='sm',
            @click='triggerMentionPicker'
          )
            template(#icon-left)
              q-icon(name='alternate_email', size='16px')
            | {{ $t('questions.discussion.mentionButtonLabel') }}

        .question-discussion__composer-right
          span.question-discussion__shortcut {{ $t('questions.discussion.sendHint') }}
          BaseButton(
            variant='secondary',
            size='sm',
            :loading='sending',
            :disabled='!draft.trim()',
            @click='sendMessage'
          )
            template(#icon-left)
              q-icon(name='send', size='15px')
            | {{ $t('questions.discussion.sendAction') }}
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Avatar, BaseButton, BaseInput } from '@coopenomics/ui-kit';
import { api as agendaApi } from 'src/entities/Agenda';
import type { IAgendaComment, ICouncilMember } from 'src/entities/Agenda/model';
import {
  decodeUsernamesToDisplayMentions,
  encodeDisplayMentionsToUsernames,
  findActiveMentionQuery,
  insertMentionAtQuery,
  parseMentionSegments,
  type ActiveMentionQuery,
} from 'src/entities/Agenda/lib/mentions';
import { useSessionStore } from 'src/entities/Session';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload, type ChainChangeSignal } from 'src/shared/lib/realtime';
import { formatToFromNow } from 'src/shared/lib/utils/dates/formatToFromNow';
import { t } from 'src/shared/i18n';

const PAGE_SIZE = 50;
const CORE_AGENDA_COMMENTS_TABLE = { code: 'core', table: 'agenda_comments' } as const;

const props = defineProps<{
  decisionId: number;
}>();

const session = useSessionStore();
const { confirm } = useConfirm();

const comments = ref<IAgendaComment[]>([]);
const totalPages = ref(1);
const loadedPage = ref(1);
const loading = ref(true);
const firstLoad = useFirstLoad(loading);
const loadingEarlier = ref(false);

const councilMembers = ref<ICouncilMember[]>([]);
const draft = ref('');
const sending = ref(false);
const selectedMentionsByDisplayName = new Map<string, string>();

const editingId = ref<string | null>(null);
const editDraft = ref('');
const savingEdit = ref(false);

const activeMention = ref<ActiveMentionQuery | null>(null);
const mentionIndex = ref(0);

const listEl = ref<HTMLElement | null>(null);
const composerEl = ref<HTMLElement | null>(null);

const hasEarlierPages = computed(() => loadedPage.value < totalPages.value);

const memberNamesByUsername = computed(() => {
  const map = new Map<string, string>();
  for (const member of councilMembers.value) {
    map.set(member.username.toLowerCase(), member.display_name);
  }
  return map;
});

const filteredMembers = computed(() => {
  if (!activeMention.value) return [];
  const q = activeMention.value.query.trim().toLowerCase();
  const me = (session.username ?? '').toLowerCase();
  const list = councilMembers.value.filter((m) => {
    if (!q) return true;
    return m.display_name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q);
  });
  return [...list].sort((a, b) => {
    const aSelf = a.username.toLowerCase() === me ? 1 : 0;
    const bSelf = b.username.toLowerCase() === me ? 1 : 0;
    return aSelf - bSelf;
  });
});

function isOwnComment(comment: IAgendaComment): boolean {
  return Boolean(session.username) && comment.author_username === session.username;
}

function isChairmanRole(role: unknown): boolean {
  return String(role ?? '').toLowerCase() === 'chairman';
}

function formatRelativeDate(value: unknown): string {
  const iso = value instanceof Date ? value.toISOString() : String(value ?? '');
  return formatToFromNow(iso);
}

function bodySegmentsOf(body: string) {
  return parseMentionSegments(body, memberNamesByUsername.value);
}

function formatFullDate(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getTextarea(): HTMLTextAreaElement | null {
  return composerEl.value?.querySelector('textarea') ?? null;
}

function focusInput(): void {
  void nextTick(() => {
    getTextarea()?.focus();
  });
}

defineExpose({ focusInput });

function syncMentionQuery(): void {
  const textarea = getTextarea();
  const cursor = textarea?.selectionStart ?? draft.value.length;
  const found = findActiveMentionQuery(draft.value, cursor);
  activeMention.value = found;
  if (!found || mentionIndex.value >= filteredMembers.value.length) {
    mentionIndex.value = 0;
  }
}

function onDraftChanged(): void {
  void nextTick(syncMentionQuery);
}

function selectMention(member: ICouncilMember): void {
  if (!activeMention.value) return;
  const label = member.display_name.trim() || member.username;
  selectedMentionsByDisplayName.set(label.toLowerCase(), member.username);
  const { text, cursorPosition } = insertMentionAtQuery(draft.value, activeMention.value, label);
  draft.value = text;
  activeMention.value = null;
  mentionIndex.value = 0;
  void nextTick(() => {
    const textarea = getTextarea();
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(cursorPosition, cursorPosition);
    }
  });
}

function triggerMentionPicker(): void {
  const textarea = getTextarea();
  const cursor = textarea?.selectionStart ?? draft.value.length;
  const before = draft.value.slice(0, cursor);
  const after = draft.value.slice(cursor);
  const needsSpace = before.length > 0 && !/\s$/.test(before);
  const insertion = needsSpace ? ' @' : '@';
  draft.value = `${before}${insertion}${after}`;
  const nextCursor = before.length + insertion.length;
  void nextTick(() => {
    const el = getTextarea();
    if (el) {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    }
    syncMentionQuery();
  });
}

function handleMentionMenuKeydown(event: KeyboardEvent): boolean {
  const count = filteredMembers.value.length;
  if (!activeMention.value || count === 0) return false;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    mentionIndex.value = (mentionIndex.value + 1) % count;
    return true;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    mentionIndex.value = (mentionIndex.value - 1 + count) % count;
    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    const target = filteredMembers.value[mentionIndex.value];
    if (target) selectMention(target);
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    activeMention.value = null;
    return true;
  }
  return false;
}

function isSubmitEnter(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.isComposing) return false;
  if (event.shiftKey || event.altKey) return false;
  return true;
}

function onComposerKeydown(event: KeyboardEvent): void {
  if (handleMentionMenuKeydown(event)) return;
  if (isSubmitEnter(event)) {
    event.preventDefault();
    void sendMessage();
  }
}

function onEditKeydown(event: KeyboardEvent): void {
  if (isSubmitEnter(event)) {
    event.preventDefault();
    void saveEdit();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelEdit();
  }
}

async function markAsRead(): Promise<void> {
  if (!props.decisionId) return;
  try {
    await agendaApi.markAgendaDiscussionRead(props.decisionId);
  } catch {
    // Отметка прочтения не блокирует просмотр обсуждения.
  }
}

async function loadLatest(silent = false): Promise<boolean> {
  if (!props.decisionId) return true;
  if (!silent) loading.value = true;
  try {
    const result = await agendaApi.loadAgendaComments(props.decisionId, {
      page: 1,
      limit: PAGE_SIZE,
      sortOrder: 'DESC',
    });
    comments.value = [...result.items].reverse();
    totalPages.value = result.totalPages;
    loadedPage.value = 1;
    void markAsRead();
    return true;
  } catch (e) {
    if (!silent) FailAlert(e);
    return false;
  } finally {
    if (!silent) loading.value = false;
  }
}

async function loadEarlier(): Promise<void> {
  if (!hasEarlierPages.value || loadingEarlier.value) return;
  loadingEarlier.value = true;
  try {
    const nextPage = loadedPage.value + 1;
    const result = await agendaApi.loadAgendaComments(props.decisionId, {
      page: nextPage,
      limit: PAGE_SIZE,
      sortOrder: 'DESC',
    });
    const earlier = [...result.items].reverse();
    const existingIds = new Set(comments.value.map((c) => c.id));
    comments.value = [...earlier.filter((c) => !existingIds.has(c.id)), ...comments.value];
    loadedPage.value = nextPage;
    totalPages.value = result.totalPages;
  } catch (e) {
    FailAlert(e);
  } finally {
    loadingEarlier.value = false;
  }
}

async function loadMembers(): Promise<void> {
  try {
    councilMembers.value = await agendaApi.loadCouncilMembers();
  } catch {
    // Автодополнение необязательно для чтения сообщений.
  }
}

async function sendMessage(): Promise<void> {
  const text = draft.value.trim();
  if (!text || sending.value) return;
  sending.value = true;
  try {
    const encodedBody = encodeDisplayMentionsToUsernames(text, councilMembers.value, selectedMentionsByDisplayName);
    const created = await agendaApi.createAgendaComment({
      decision_id: props.decisionId,
      body: encodedBody,
    });
    draft.value = '';
    selectedMentionsByDisplayName.clear();
    activeMention.value = null;
    if (!comments.value.some((c) => c.id === created.id)) {
      comments.value = [...comments.value, created];
    }
    await nextTick();
    if (listEl.value) {
      listEl.value.scrollTop = listEl.value.scrollHeight;
    }
  } catch (e) {
    FailAlert(e);
  } finally {
    sending.value = false;
  }
}

function startEdit(comment: IAgendaComment): void {
  editingId.value = comment.id;
  editDraft.value = decodeUsernamesToDisplayMentions(comment.body, memberNamesByUsername.value);
}

function cancelEdit(): void {
  editingId.value = null;
  editDraft.value = '';
}

async function saveEdit(): Promise<void> {
  const id = editingId.value;
  const text = editDraft.value.trim();
  if (!id || !text || savingEdit.value) return;
  savingEdit.value = true;
  try {
    const encodedBody = encodeDisplayMentionsToUsernames(text, councilMembers.value);
    const updated = await agendaApi.updateAgendaComment({ id, body: encodedBody });
    comments.value = comments.value.map((c) => (c.id === updated.id ? updated : c));
    cancelEdit();
    SuccessAlert(t('questions.discussion.updateSuccess'));
  } catch (e) {
    FailAlert(e);
  } finally {
    savingEdit.value = false;
  }
}

async function removeComment(comment: IAgendaComment): Promise<void> {
  const confirmed = await confirm({
    title: t('questions.discussion.deleteConfirmTitle'),
    message: t('questions.discussion.deleteConfirmMessage'),
    confirmLabel: t('questions.discussion.deleteConfirmButton'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    await agendaApi.deleteAgendaComment({ id: comment.id });
    comments.value = comments.value.filter((c) => c.id !== comment.id);
    SuccessAlert(t('questions.discussion.deleteSuccess'));
  } catch (e) {
    FailAlert(e);
  }
}

// realtime: живое обновление ленты обсуждения текущего вопроса по сигналу core::agenda_comments
useLiveReload([CORE_AGENDA_COMMENTS_TABLE], async (signals?: ChainChangeSignal[]) => {
  if (signals && signals.length > 0) {
    const relevant = signals.some((s) => Number(s.primary_key) === props.decisionId);
    if (!relevant) return true;
  }
  return loadLatest(true);
});

watch(
  () => props.decisionId,
  () => {
    comments.value = [];
    loadedPage.value = 1;
    totalPages.value = 1;
    void loadLatest(false);
  },
  { immediate: true },
);

onMounted(() => {
  void loadMembers();
});
</script>

<style lang="scss" scoped>
.question-discussion {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.question-discussion__skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
.question-discussion__skel-row {
  display: block;
  width: 100%;
  height: 52px;
  border-radius: var(--p-r-sm);
}

.question-discussion__load-earlier {
  display: flex;
  justify-content: center;
}

.question-discussion__empty {
  margin: 0;
  padding: var(--p-1) 0 var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.question-discussion__list {
  display: flex;
  flex-direction: column;
}

.question-discussion__item {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
  padding: var(--p-3) 0;
  border-bottom: 1px solid var(--p-line);
}
.question-discussion__item:first-child {
  padding-top: var(--p-1);
}
.question-discussion__item:last-child {
  border-bottom: none;
  padding-bottom: var(--p-2);
}

.question-discussion__avatar {
  flex: 0 0 auto;
  padding-top: 1px;
}

.question-discussion__content {
  flex: 1 1 auto;
  min-width: 0;
}

.question-discussion__meta {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-1);
  min-height: 24px;
}

.question-discussion__meta-main {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px var(--p-2);
  min-width: 0;
}

.question-discussion__author {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.question-discussion__role {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}

.question-discussion__time,
.question-discussion__edited {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}

.question-discussion__item-actions {
  flex: 0 0 auto;
  margin: -4px -4px 0 0;
  opacity: 0.45;
  transition: opacity var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.question-discussion__item:hover .question-discussion__item-actions,
.question-discussion__item:focus-within .question-discussion__item-actions {
  opacity: 1;
}

.question-discussion__body {
  font-size: var(--p-fs-body);
  line-height: 1.55;
  color: var(--p-ink-1);
  white-space: pre-wrap;
  word-break: break-word;
  max-width: 72ch;
}

.question-discussion__mention {
  display: inline;
  padding: 1px 5px;
  border-radius: var(--p-r-xs);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  font-weight: 500;
}

.question-discussion__edit-box {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  margin-top: var(--p-1);
}
.question-discussion__edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
}

.question-discussion__composer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding-top: var(--p-2);
}

.question-discussion__mentions-popup {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  margin-bottom: var(--p-2);
  max-height: 220px;
  overflow-y: auto;
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md);
  box-shadow: var(--p-shadow-pop);
  padding: var(--p-1);
  z-index: 20;
}

.question-discussion__mention-option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--p-2);
  padding: var(--p-2);
  border: none;
  border-radius: var(--p-r-sm);
  background: transparent;
  color: var(--p-ink);
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.question-discussion__mention-option:hover,
.question-discussion__mention-option--active {
  background: var(--p-surface-2);
}

.question-discussion__mention-info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.question-discussion__mention-name {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.question-discussion__mention-user {
  font-size: var(--p-fs-meta);
  font-family: var(--p-mono);
  color: var(--p-ink-3);
}
.question-discussion__mention-role {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  flex-shrink: 0;
}

.question-discussion__composer-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
}
.question-discussion__composer-left,
.question-discussion__composer-right {
  display: inline-flex;
  align-items: center;
  gap: var(--p-3);
}
.question-discussion__shortcut {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  white-space: nowrap;
}

@media (max-width: 720px) {
  .question-discussion__shortcut {
    display: none;
  }
}

@media (max-width: 600px) {
  .question-discussion__item-actions {
    opacity: 1;
  }
}
</style>
