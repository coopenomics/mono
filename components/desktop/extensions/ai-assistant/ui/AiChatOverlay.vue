<template lang="pug">
//- Режим 1: Правая выдвижная панель (по умолчанию)
DetailsDrawer(
  v-if='!aiStore.expanded',
  v-model='aiStore.drawerOpen',
  :title='$t("aiAssistant.chat.drawerTitle")',
  :width='460',
  :min-width='380',
  :max-width='720',
  flush,
  resizable,
  storage-key='ai-assistant-chat-width'
)
  .ai-shell
    //- Компактная линейная шапка управления диалогами
    .ai-topbar
      button.ai-session-trigger(type='button')
        q-icon(name='chat_bubble_outline', size='15px')
        span.ai-session-trigger__title {{ activeSessionTitle }}
        q-icon(name='expand_more', size='16px')
        q-menu(auto-close, anchor='bottom left', self='top left', :offset='[0, 6]')
          q-list.ai-session-menu(dense)
            q-item(
              v-for='s in aiStore.sessions',
              :key='s.id',
              clickable,
              :active='s.id === aiStore.activeSessionId',
              @click='aiStore.selectSession(s.id)'
            )
              q-item-section
                q-item-label.ai-session-menu__title {{ s.title }}
              q-item-section(side)
                button.ai-icon-btn.ai-icon-btn--xs(
                  type='button',
                  :title='$t("aiAssistant.chat.deleteSession")',
                  @click.stop='aiStore.deleteSession(s.id)'
                )
                  q-icon(name='delete_outline', size='14px')

      .ai-topbar__actions
        button.ai-icon-btn(
          type='button',
          :title='$t("aiAssistant.chat.newSession")',
          @click='aiStore.createNewSession()'
        )
          q-icon(name='edit_square', size='16px')
        button.ai-icon-btn(
          type='button',
          :class='{ "ai-icon-btn--active": showMemories }',
          :title='$t("aiAssistant.chat.memoriesTitle")',
          @click='onToggleMemories'
        )
          q-icon(name='psychology', size='17px')
        button.ai-icon-btn(
          type='button',
          :title='$t("aiAssistant.chat.expandFullscreen")',
          @click='aiStore.expanded = true'
        )
          q-icon(name='open_in_full', size='16px')

    //- Выдвижная панель памяти
    .ai-memories(v-if='showMemories')
      .ai-memories__head
        span {{ $t('aiAssistant.chat.memoriesHeading', { count: memories.length }) }}
        button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='showMemories = false')
          q-icon(name='close', size='14px')
      .ai-memories__empty(v-if='memories.length === 0')
        | {{ $t('aiAssistant.chat.memoriesEmpty') }}
      .ai-memories__item(v-for='m in memories', :key='m.id')
        span {{ m.fact }}
        button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='onDeleteMemory(m.id)')
          q-icon(name='close', size='13px')

    //- Лента сообщений
    .ai-messages(ref='messagesEl')
      .ai-welcome(v-if='aiStore.messages.length === 0 && !aiStore.sending')
        .ai-welcome__badge
          q-icon(name='auto_awesome', size='22px')
        .ai-welcome__title {{ $t('aiAssistant.chat.welcomeTitle') }}
        .ai-welcome__sub {{ $t('aiAssistant.chat.welcomeSubtitle') }}
        .ai-welcome__prompts
          button.ai-prompt-chip(
            v-for='prompt in quickPrompts',
            :key='prompt',
            type='button',
            @click='onQuickPrompt(prompt)'
          )
            span {{ prompt }}
            q-icon(name='north_east', size='14px')

      template(v-else)
        .ai-turn(
          v-for='msg in aiStore.messages',
          :key='msg.id',
          :class='msg.role === "user" ? "ai-turn--user" : "ai-turn--assistant"'
        )
          .ai-turn__avatar(v-if='msg.role !== "user"')
            q-icon(name='auto_awesome', size='14px')
          .ai-turn__body
            details.ai-steps(v-if='msg.toolCalls && msg.toolCalls.length > 0')
              summary
                q-icon(name='manage_search', size='14px')
                span {{ $t('aiAssistant.chat.toolStepsSummary', { count: msg.toolCalls.length }) }}
              ul
                li(v-for='(step, idx) in msg.toolCalls', :key='idx') {{ step.status }}

            .ai-turn__text(v-html='renderMarkdown(msg.content)')

            //- Карточка подтверждения мутации
            .ai-action(v-if='msg.pendingAction')
              .ai-action__head
                span.ai-action__title {{ $t('aiAssistant.action.proposedTitle') }}
                BaseBadge(:variant='actionStatusVariant(effectiveActionStatus(msg.pendingAction))')
                  | {{ actionStatusLabel(effectiveActionStatus(msg.pendingAction)) }}
              .ai-action__summary {{ msg.pendingAction.summary }}
              .ai-action__params(v-if='actionStructuredParams(msg.pendingAction).length > 0')
                .ai-action__param(
                  v-for='param in actionStructuredParams(msg.pendingAction)',
                  :key='param.label'
                )
                  span.ai-action__param-label {{ param.label }}:
                  span.ai-action__param-val(:class='{ "t-mono": param.mono }') {{ param.value }}
              .ai-action__error(v-if='msg.pendingAction.error') {{ msg.pendingAction.error }}
              .ai-action__buttons(v-if='effectiveActionStatus(msg.pendingAction) === "pending"')
                BaseButton(
                  variant='primary',
                  size='sm',
                  :loading='confirmingActionId === msg.pendingAction.actionId',
                  :disabled='confirmingActionId !== null',
                  @click='onConfirmAction(msg, true)'
                ) {{ actionConfirmLabel(msg.pendingAction.mutation) }}
                BaseButton(
                  variant='ghost',
                  size='sm',
                  :disabled='confirmingActionId !== null',
                  @click='onConfirmAction(msg, false)'
                ) {{ $t('aiAssistant.action.cancel') }}

            .ai-turn__cost(v-if='msg.role === "assistant" && msg.costRub > 0')
              | {{ msg.costRub.toFixed(4) }} ₽

        //- Живой индикатор размышлений и стриминга
        .ai-turn.ai-turn--assistant(v-if='aiStore.sending || aiStore.thinking || aiStore.streamingText')
          .ai-turn__avatar
            q-icon(name='auto_awesome', size='14px')
          .ai-turn__body
            .ai-thinking(v-if='aiStore.sending || aiStore.thinking')
              q-spinner(size='13px', color='primary')
              span {{ aiStore.toolSteps.length ? aiStore.toolSteps[aiStore.toolSteps.length - 1] : $t('aiAssistant.chat.thinking') }}
            .ai-turn__text(v-if='aiStore.streamingText', v-html='renderMarkdown(aiStore.streamingText)')

      BaseBanner.q-mt-sm(v-if='aiStore.errorText', variant='neg') {{ aiStore.errorText }}

    //- Монолитная капсула ввода (стиль Claude / Linear / ChatGPT)
    .ai-composer-wrap
      .ai-composer(:class='{ "ai-composer--focused": composerFocused }')
        textarea.ai-composer__textarea(
          ref='textareaEl',
          v-model='draft',
          rows='1',
          :placeholder='$t("aiAssistant.chat.inputPlaceholder")',
          :disabled='aiStore.sending',
          @focus='composerFocused = true',
          @blur='composerFocused = false',
          @input='autoResizeTextarea',
          @keydown.enter.exact.prevent='onSend'
        )
        .ai-composer__bar
          span.ai-composer__meta {{ quotaLabel || $t('aiAssistant.chat.inputHint') }}
          .ai-composer__btns
            button.ai-icon-btn(
              v-if='aiStore.access?.voiceEnabled',
              type='button',
              :class='{ "ai-icon-btn--rec": recording }',
              :disabled='aiStore.sending || transcribing || startingVoice',
              :title='recording ? $t("aiAssistant.chat.stopRecording") : $t("aiAssistant.chat.voiceInput")',
              @click='onToggleVoice'
            )
              q-icon(:name='recording ? "stop" : "mic"', size='17px')
              span.ai-rec-timer(v-if='recording') {{ $t('aiAssistant.chat.secondsShort', { sec: recordSeconds }) }}
            button.ai-send-btn(
              type='button',
              :disabled='(!draft.trim() && !recording) || aiStore.sending || transcribing',
              :title='recording ? $t("aiAssistant.chat.stopAndSend") : $t("aiAssistant.chat.send")',
              @click='onSend'
            )
              q-icon(name='arrow_upward', size='16px')

//- Режим 2: Полноэкранный диалог (как ChatGPT / Claude / Linear)
Teleport(to='body')
  .ai-fullscreen(v-if='aiStore.drawerOpen && aiStore.expanded', tabindex='-1')
    //- Левая колонка истории диалогов
    aside.ai-fs-sidebar
      .ai-fs-sidebar__head
        .ai-fs-brand
          span.ai-fs-brand__icon
            q-icon(name='auto_awesome', size='16px')
          span.ai-fs-brand__title {{ $t('aiAssistant.chat.brandTitle') }}
        button.ai-icon-btn(
          type='button',
          :title='$t("aiAssistant.chat.newSession")',
          @click='aiStore.createNewSession()'
        )
          q-icon(name='edit_square', size='16px')

      .ai-fs-sidebar__list
        .ai-fs-session(
          v-for='s in aiStore.sessions',
          :key='s.id',
          :class='{ "ai-fs-session--active": s.id === aiStore.activeSessionId }',
          @click='aiStore.selectSession(s.id)'
        )
          span.ai-fs-session__title {{ s.title }}
          button.ai-icon-btn.ai-icon-btn--xs.ai-fs-session__del(
            type='button',
            :title='$t("aiAssistant.chat.deleteSession")',
            @click.stop='aiStore.deleteSession(s.id)'
          )
            q-icon(name='delete_outline', size='14px')

      .ai-fs-sidebar__foot
        button.ai-fs-mem-btn(
          type='button',
          :class='{ "ai-fs-mem-btn--active": showMemories }',
          @click='onToggleMemories'
        )
          q-icon(name='psychology', size='16px')
          span {{ $t('aiAssistant.chat.memoriesSidebar') }}

    //- Основная область чата
    main.ai-fs-main
      header.ai-fs-header
        .ai-fs-header__title {{ activeSessionTitle }}
        .ai-fs-header__actions
          button.ai-icon-btn(
            type='button',
            :title='$t("aiAssistant.chat.collapseToDrawer")',
            @click='aiStore.expanded = false'
          )
            q-icon(name='close_fullscreen', size='17px')
          button.ai-icon-btn(
            type='button',
            :title='$t("aiAssistant.chat.close")',
            @click='onCloseAll'
          )
            q-icon(name='close', size='18px')

      .ai-memories.ai-memories--fs(v-if='showMemories')
        .ai-memories__head
          span {{ $t('aiAssistant.chat.memoriesHeading', { count: memories.length }) }}
          button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='showMemories = false')
            q-icon(name='close', size='14px')
        .ai-memories__empty(v-if='memories.length === 0')
          | {{ $t('aiAssistant.chat.memoriesEmpty') }}
        .ai-memories__item(v-for='m in memories', :key='m.id')
          span {{ m.fact }}
          button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='onDeleteMemory(m.id)')
            q-icon(name='close', size='13px')

      .ai-messages.ai-messages--fs(ref='fsMessagesEl')
        .ai-fs-container
          .ai-welcome.ai-welcome--fs(v-if='aiStore.messages.length === 0 && !aiStore.sending')
            .ai-welcome__badge
              q-icon(name='auto_awesome', size='24px')
            .ai-welcome__title {{ $t('aiAssistant.chat.welcomeTitle') }}
            .ai-welcome__sub {{ $t('aiAssistant.chat.welcomeSubtitle') }}
            .ai-welcome__prompts
              button.ai-prompt-chip(
                v-for='prompt in quickPrompts',
                :key='prompt',
                type='button',
                @click='onQuickPrompt(prompt)'
              )
                span {{ prompt }}
                q-icon(name='north_east', size='14px')

          template(v-else)
            .ai-turn(
              v-for='msg in aiStore.messages',
              :key='msg.id',
              :class='msg.role === "user" ? "ai-turn--user" : "ai-turn--assistant"'
            )
              .ai-turn__avatar(v-if='msg.role !== "user"')
                q-icon(name='auto_awesome', size='14px')
              .ai-turn__body
                details.ai-steps(v-if='msg.toolCalls && msg.toolCalls.length > 0')
                  summary
                    q-icon(name='manage_search', size='14px')
                    span {{ $t('aiAssistant.chat.toolStepsSummary', { count: msg.toolCalls.length }) }}
                  ul
                    li(v-for='(step, idx) in msg.toolCalls', :key='idx') {{ step.status }}

                .ai-turn__text(v-html='renderMarkdown(msg.content)')

                .ai-action(v-if='msg.pendingAction')
                  .ai-action__head
                    span.ai-action__title {{ $t('aiAssistant.action.proposedTitle') }}
                    BaseBadge(:variant='actionStatusVariant(effectiveActionStatus(msg.pendingAction))')
                      | {{ actionStatusLabel(effectiveActionStatus(msg.pendingAction)) }}
                  .ai-action__summary {{ msg.pendingAction.summary }}
                  .ai-action__params(v-if='actionStructuredParams(msg.pendingAction).length > 0')
                    .ai-action__param(
                      v-for='param in actionStructuredParams(msg.pendingAction)',
                      :key='param.label'
                    )
                      span.ai-action__param-label {{ param.label }}:
                      span.ai-action__param-val(:class='{ "t-mono": param.mono }') {{ param.value }}
                  .ai-action__error(v-if='msg.pendingAction.error') {{ msg.pendingAction.error }}
                  .ai-action__buttons(v-if='effectiveActionStatus(msg.pendingAction) === "pending"')
                    BaseButton(
                      variant='primary',
                      size='sm',
                      :loading='confirmingActionId === msg.pendingAction.actionId',
                      :disabled='confirmingActionId !== null',
                      @click='onConfirmAction(msg, true)'
                    ) {{ actionConfirmLabel(msg.pendingAction.mutation) }}
                    BaseButton(
                      variant='ghost',
                      size='sm',
                      :disabled='confirmingActionId !== null',
                      @click='onConfirmAction(msg, false)'
                    ) {{ $t('aiAssistant.action.cancel') }}

                .ai-turn__cost(v-if='msg.role === "assistant" && msg.costRub > 0')
                  | {{ msg.costRub.toFixed(4) }} ₽

            .ai-turn.ai-turn--assistant(v-if='aiStore.sending || aiStore.thinking || aiStore.streamingText')
              .ai-turn__avatar
                q-icon(name='auto_awesome', size='14px')
              .ai-turn__body
                .ai-thinking(v-if='aiStore.sending || aiStore.thinking')
                  q-spinner(size='13px', color='primary')
                  span {{ aiStore.toolSteps.length ? aiStore.toolSteps[aiStore.toolSteps.length - 1] : $t('aiAssistant.chat.thinking') }}
                .ai-turn__text(v-if='aiStore.streamingText', v-html='renderMarkdown(aiStore.streamingText)')

          BaseBanner.q-mt-sm(v-if='aiStore.errorText', variant='neg') {{ aiStore.errorText }}

      .ai-composer-wrap.ai-composer-wrap--fs
        .ai-fs-container
          .ai-composer(:class='{ "ai-composer--focused": composerFocused }')
            textarea.ai-composer__textarea(
              ref='fsTextareaEl',
              v-model='draft',
              rows='1',
              :placeholder='$t("aiAssistant.chat.inputPlaceholder")',
              :disabled='aiStore.sending',
              @focus='composerFocused = true',
              @blur='composerFocused = false',
              @input='autoResizeTextarea',
              @keydown.enter.exact.prevent='onSend'
            )
            .ai-composer__bar
              span.ai-composer__meta {{ quotaLabel || $t('aiAssistant.chat.inputHint') }}
              .ai-composer__btns
                button.ai-icon-btn(
                  v-if='aiStore.access?.voiceEnabled',
                  type='button',
                  :class='{ "ai-icon-btn--rec": recording }',
                  :disabled='aiStore.sending || transcribing || startingVoice',
                  :title='recording ? $t("aiAssistant.chat.stopRecording") : $t("aiAssistant.chat.voiceInput")',
                  @click='onToggleVoice'
                )
                  q-icon(:name='recording ? "stop" : "mic"', size='17px')
                  span.ai-rec-timer(v-if='recording') {{ $t('aiAssistant.chat.secondsShort', { sec: recordSeconds }) }}
                button.ai-send-btn(
                  type='button',
                  :disabled='(!draft.trim() && !recording) || aiStore.sending || transcribing',
                  :title='recording ? $t("aiAssistant.chat.stopAndSend") : $t("aiAssistant.chat.send")',
                  @click='onSend'
                )
                  q-icon(name='arrow_upward', size='16px')

//- Универсальное окно подписи документа (канон IsolatedAppFrame)
BaseDialog(
  v-model='signDialog',
  size='xl',
  canvas,
  :close-on-backdrop='!signing',
  :close-on-escape='!signing',
  :close-on-route-change='!signing',
  :hide-close-button='signing'
)
  template(#head)
    .sign-head
      .sign-head__mark
        q-icon(name='draw', size='20px')
      span.sign-head__title {{ $t('aiAssistant.sign.dialogTitle') }}
  .sign-sheet
    iframe.sign-sheet__page(
      v-if='pendingDocument',
      sandbox='',
      referrerpolicy='no-referrer',
      :srcdoc='signDocHtml',
      :title='signDocTitle'
    )
  BaseBanner.q-mt-md(v-if='signError', variant='neg') {{ signError }}
  template(#footer)
    BaseButton(variant='primary', :loading='signing', @click='confirmSign') {{ $t('aiAssistant.sign.submit') }}
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseDialog,
  DECLINED_BY_MEMBER,
  DetailsDrawer,
} from '@coopenomics/ui-kit';
import { aiAssistantApi, type AiMessage, type AiPendingAction } from '../api/aiAssistantApi';
import { t } from '../i18n';
import { renderMarkdown } from '../lib/renderMarkdown';
import { useAiAssistantStore } from '../model/useAiAssistantStore';
import { useCreateProjectOfFreeDecision } from 'src/features/FreeDecision/CreateProject/model';
import { useVoteForDecision } from 'src/features/Decision/VoteForDecision/model';
import { useVoteAgainstDecision } from 'src/features/Decision/VoteAgainstDecision/model';
import { api as authorizeDecisionApi } from 'src/features/Decision/AuthorizeAndExecDecision/api';
import { useDecisionProcessor } from 'src/processes/process-decisions';
import { signDocument, type ZGeneratedDocument } from 'src/shared/lib/document/model/entity';
import type { Cooperative } from 'cooptypes';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { useGlobalStore } from 'src/shared/store';

const route = useRoute();
const aiStore = useAiAssistantStore();
const sessionStore = useSessionStore();
const systemStore = useSystemStore();
const globalStore = useGlobalStore();

const draft = ref('');
const composerFocused = ref(false);
const messagesEl = ref<HTMLElement | null>(null);
const fsMessagesEl = ref<HTMLElement | null>(null);
const textareaEl = ref<HTMLTextAreaElement | null>(null);
const fsTextareaEl = ref<HTMLTextAreaElement | null>(null);
const confirmingActionId = ref<string | null>(null);
const showMemories = ref(false);
const memories = ref<Array<{ id: string; fact: string; updatedAt: string }>>([]);

// Универсальный диалог подписи документа: агент никогда не подписывает сам —
// пайщик всегда видит оригинал HTML-документа от ядра и явно жмёт «Подписать документ».
const signDialog = ref(false);
const signing = ref(false);
const signError = ref('');
const pendingDocument = shallowRef<ZGeneratedDocument | null>(null);
let pendingSign: {
  resolve: (value: Cooperative.Document.ISignedDocument2) => void;
  reject: (reason: Error) => void;
} | null = null;

const signDocTitle = computed(() => {
  const doc = pendingDocument.value;
  if (!doc) return '';
  const metaTitle = (doc.meta as { title?: string } | undefined)?.title;
  if (metaTitle) return metaTitle;
  return String(doc.full_title ?? '').replace(/\.pdf$/i, '').split(' - ')[0];
});

const signDocHtml = computed(() => {
  const html = String(pendingDocument.value?.html ?? '');
  const style = '<style>html{background:#fff}body{zoom:0.8;max-width:860px;margin:0 auto;padding:24px 32px}</style>';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + style) : style + html;
});

function rejectPendingSign() {
  const prev = pendingSign;
  pendingSign = null;
  pendingDocument.value = null;
  if (prev) {
    prev.reject(Object.assign(new Error(t('aiAssistant.sign.cancelled')), { code: DECLINED_BY_MEMBER }));
  }
}

watch(signDialog, (open) => {
  if (!open && pendingSign) {
    rejectPendingSign();
  }
});

function requestMemberSignature(doc: ZGeneratedDocument): Promise<Cooperative.Document.ISignedDocument2> {
  rejectPendingSign();
  pendingDocument.value = doc;
  signError.value = '';
  signDialog.value = true;
  return new Promise((resolve, reject) => {
    pendingSign = { resolve, reject };
  });
}

async function confirmSign() {
  const currentDoc = pendingDocument.value;
  const current = pendingSign;
  if (!currentDoc || !current || signing.value) return;
  signing.value = true;
  signError.value = '';
  try {
    const signed = await signDocument(currentDoc, sessionStore.username);
    if (pendingSign === current) {
      pendingSign = null;
      pendingDocument.value = null;
      signDialog.value = false;
    }
    if (current) {
      current.resolve(signed);
    }
  } catch (e: unknown) {
    signError.value = e instanceof Error ? e.message : t('aiAssistant.sign.failed');
  } finally {
    signing.value = false;
  }
}

const recording = ref(false);
const startingVoice = ref(false);
const transcribing = ref(false);
const recordSeconds = ref(0);
let mediaRecorder: MediaRecorder | null = null;
let activeStream: MediaStream | null = null;
let recordChunks: Blob[] = [];
let recordTimer: ReturnType<typeof setInterval> | null = null;
let recordStartedAt = 0;
let sendAfterTranscribe = false;
let voiceSessionToken = 0;
let invalidateActiveVoice: (() => void) | null = null;

interface FreeDecisionDraftCacheEntry {
  projectId: string | number;
  generatedDocument: ZGeneratedDocument;
}
const freeDecisionDraftCache = new Map<string, FreeDecisionDraftCacheEntry>();
const CLIENT_DONE_MAX = 50;
const clientDoneIds = ref<Set<string>>(new Set());

function clientDoneStorageKey(username: string): string {
  return `ai_client_done:${username}`;
}

function readClientDoneIds(username: string): string[] {
  if (!username || typeof sessionStorage === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(clientDoneStorageKey(username));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function markClientActionDone(actionId: string): void {
  const username = sessionStore.username;
  if (!username || !actionId) return;
  const next = [...readClientDoneIds(username).filter((id) => id !== actionId), actionId].slice(-CLIENT_DONE_MAX);
  clientDoneIds.value = new Set(next);
  try {
    sessionStorage.setItem(clientDoneStorageKey(username), JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function isClientActionDone(pa: AiPendingAction): boolean {
  return pa.mutation.startsWith('CLIENT:') && clientDoneIds.value.has(pa.actionId);
}

function effectiveActionStatus(pa: AiPendingAction): AiPendingAction['status'] {
  if (pa.status === 'pending' && isClientActionDone(pa)) return 'confirmed';
  return pa.status;
}

watch(
  () => sessionStore.username,
  (username) => {
    clientDoneIds.value = new Set(username ? readClientDoneIds(username) : []);
  },
  { immediate: true }
);

const activeSessionTitle = computed(() => {
  const found = aiStore.sessions.find((s) => s.id === aiStore.activeSessionId);
  return found?.title || t('aiAssistant.chat.newSession');
});

const quickPrompts = computed(() => {
  const role = aiStore.access?.roleGroup;
  if (role === 'chairman' || role === 'council') {
    return [
      t('aiAssistant.chat.prompts.council1'),
      t('aiAssistant.chat.prompts.council2'),
      t('aiAssistant.chat.prompts.council3'),
    ];
  }
  return [
    t('aiAssistant.chat.prompts.member1'),
    t('aiAssistant.chat.prompts.member2'),
    t('aiAssistant.chat.prompts.member3'),
  ];
});

const quotaLabel = computed(() => {
  const a = aiStore.access;
  if (!a || a.isFreeModel) return '';
  if (a.dailyLimitRub && a.dailyLimitRub > 0) {
    return t('aiAssistant.chat.dailyQuota', {
      spent: (a.dailySpentRub ?? 0).toFixed(2),
      limit: a.dailyLimitRub,
    });
  }
  return '';
});

function autoResizeTextarea() {
  const el = aiStore.expanded ? fsTextareaEl.value : textareaEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

function scrollToBottom(withDelay = false) {
  const apply = () => {
    const el = aiStore.expanded ? fsMessagesEl.value : messagesEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  };
  void nextTick(() => {
    apply();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(apply);
    }
    if (withDelay) {
      // timing: ui — прокрутка ленты после завершения анимации открытия панели
      setTimeout(apply, 160);
    }
  });
}

watch(
  () => [
    aiStore.drawerOpen,
    aiStore.activeSessionId,
    aiStore.messages,
    aiStore.messages.length,
    aiStore.streamingText,
    aiStore.toolSteps.length,
    aiStore.expanded,
  ],
  ([open, sessionId], [prevOpen, prevSessionId]) => {
    const needsDelay = Boolean(open && (!prevOpen || sessionId !== prevSessionId));
    scrollToBottom(needsDelay);
  }
);

function cancelVoiceRecording() {
  voiceSessionToken += 1;
  invalidateActiveVoice?.();
  invalidateActiveVoice = null;
  sendAfterTranscribe = false;
  recording.value = false;
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.stop();
    } catch {
      activeStream?.getTracks().forEach((tr) => tr.stop());
      activeStream = null;
      mediaRecorder = null;
    }
  } else {
    activeStream?.getTracks().forEach((tr) => tr.stop());
    activeStream = null;
    mediaRecorder = null;
  }
  recordChunks = [];
}

watch(
  () => aiStore.drawerOpen,
  (open) => {
    if (!open) {
      cancelVoiceRecording();
    }
  }
);

watch(
  () => [sessionStore.isAuth, sessionStore.username] as const,
  ([isAuth, username], [prevAuth, prevUsername]) => {
    if (isAuth === prevAuth && username === prevUsername) return;
    cancelVoiceRecording();
    transcribing.value = false;
    startingVoice.value = false;
    freeDecisionDraftCache.clear();
    rejectPendingSign();
    signDialog.value = false;
    signError.value = '';
    signing.value = false;
    memories.value = [];
    showMemories.value = false;
    draft.value = '';
    confirmingActionId.value = null;
    if (!isAuth || username !== prevUsername) {
      aiStore.reset();
      if (isAuth) {
        void aiStore.loadAccess();
      }
    }
  }
);

function onCloseAll() {
  aiStore.expanded = false;
  aiStore.closeChat();
}

async function onToggleMemories() {
  showMemories.value = !showMemories.value;
  if (!showMemories.value) return;
  const epoch = aiStore.storeEpoch;
  try {
    const list = await aiAssistantApi.listUserMemories();
    if (epoch !== aiStore.storeEpoch) return;
    memories.value = list;
  } catch (err: unknown) {
    if (epoch !== aiStore.storeEpoch) return;
    aiStore.errorText = err instanceof Error ? err.message : String(err);
  }
}

async function onDeleteMemory(id: string) {
  const epoch = aiStore.storeEpoch;
  try {
    await aiAssistantApi.deleteUserMemory(id);
    if (epoch !== aiStore.storeEpoch) return;
    memories.value = memories.value.filter((m) => m.id !== id);
  } catch (err: unknown) {
    if (epoch !== aiStore.storeEpoch) return;
    aiStore.errorText = err instanceof Error ? err.message : String(err);
  }
}

async function onQuickPrompt(text: string) {
  draft.value = text;
  await onSend();
}

async function onSend() {
  if (recording.value) {
    sendAfterTranscribe = true;
    mediaRecorder?.stop();
    return;
  }
  const text = draft.value.trim();
  if (!text || aiStore.sending || transcribing.value) return;
  const epoch = aiStore.storeEpoch;
  draft.value = '';
  void nextTick(() => autoResizeTextarea());
  const pageContext = `${route.path}${route.meta?.title ? ` (${String(route.meta.title)})` : ''}`;
  const ok = await aiStore.sendMessage(text, pageContext);
  if (epoch !== aiStore.storeEpoch) return;
  if (!ok && !draft.value) {
    draft.value = text;
    void nextTick(() => autoResizeTextarea());
  }
}

async function getOrCreateFreeDecisionDraft(
  actionId: string,
  vars: Record<string, unknown>,
  title: string,
  normalizedTitle: string | undefined,
  epoch: number
): Promise<FreeDecisionDraftCacheEntry | null> {
  const existing = freeDecisionDraftCache.get(actionId);
  if (existing) return existing;

  const { createProjectInput, createProjectOfFreeDecision, generateProjectDocumentOfFreeDecision } =
    useCreateProjectOfFreeDecision();
  createProjectInput.value = {
    title,
    question: String(vars.question ?? ''),
    decision: String(vars.decision ?? ''),
  };
  const createdProject = await createProjectOfFreeDecision();
  if (epoch !== aiStore.storeEpoch) return null;

  const generatedDocument = await generateProjectDocumentOfFreeDecision({
    coopname: systemStore.info.coopname,
    project_id: createdProject.id,
    username: sessionStore.username,
    title: normalizedTitle,
  });
  if (epoch !== aiStore.storeEpoch) return null;

  const entry: FreeDecisionDraftCacheEntry = {
    projectId: createdProject.id,
    generatedDocument: generatedDocument as unknown as ZGeneratedDocument,
  };
  freeDecisionDraftCache.set(actionId, entry);
  return entry;
}

async function executePublishFreeDecision(pa: AiPendingAction, actionId: string, epoch: number): Promise<void> {
  const vars = (pa.variables ?? {}) as Record<string, unknown>;
  const title = String(vars.title ?? '').trim();
  const normalizedTitle = title ? title.substring(0, 200) : undefined;
  const cached = await getOrCreateFreeDecisionDraft(actionId, vars, title, normalizedTitle, epoch);
  if (!cached) return;

  const signedDocument = await requestMemberSignature(cached.generatedDocument);
  if (epoch !== aiStore.storeEpoch) return;

  const { publishProjectOfFreeDecision } = useCreateProjectOfFreeDecision();
  await publishProjectOfFreeDecision({
    coopname: systemStore.info.coopname,
    document: signedDocument,
    meta: normalizedTitle ? JSON.stringify({ title: normalizedTitle }) : '',
    username: sessionStore.username,
  });
  freeDecisionDraftCache.delete(actionId);
}

async function executeVoteCouncilDecision(pa: AiPendingAction, epoch: number): Promise<void> {
  const vars = (pa.variables ?? {}) as Record<string, unknown>;
  const decisionId = Number(vars.decision_id);
  const vote = String(vars.vote ?? 'for').toLowerCase();
  if (!Number.isFinite(decisionId) || decisionId <= 0) {
    throw new Error(t('aiAssistant.action.invalidDecisionId'));
  }
  if (!sessionStore.session) {
    throw new Error(t('aiAssistant.action.sessionMissing'));
  }
  await globalStore.ensureSigningKey();
  if (epoch !== aiStore.storeEpoch) return;
  const txResult =
    vote === 'against'
      ? await useVoteAgainstDecision().voteAgainstDecision(decisionId)
      : await useVoteForDecision().voteForDecision(decisionId);
  if (epoch !== aiStore.storeEpoch) return;
  if (!txResult) {
    throw new Error(t('aiAssistant.action.txFailed'));
  }
}

async function executeAuthorizeCouncilDecision(pa: AiPendingAction, epoch: number): Promise<void> {
  const vars = (pa.variables ?? {}) as Record<string, unknown>;
  const decisionId = Number(vars.decision_id);
  if (!Number.isFinite(decisionId) || decisionId <= 0) {
    throw new Error(t('aiAssistant.action.invalidDecisionIdShort'));
  }
  const { decisions, loadDecisions, generateDecisionDocument } = useDecisionProcessor();
  await loadDecisions(systemStore.info.coopname);
  if (epoch !== aiStore.storeEpoch) return;
  const row = decisions.value.find((r) => Number(r.table?.id) === decisionId);
  if (!row) {
    throw new Error(t('aiAssistant.action.decisionNotFound', { id: decisionId }));
  }
  const generatedDocument = await generateDecisionDocument(row);
  if (epoch !== aiStore.storeEpoch) return;
  const signedDocument = await requestMemberSignature(generatedDocument as unknown as ZGeneratedDocument);
  if (epoch !== aiStore.storeEpoch) return;
  await authorizeDecisionApi.authorizeDecision({
    coopname: systemStore.info.coopname,
    chairman: sessionStore.username,
    decision_id: decisionId,
    document: signedDocument,
  });
}

async function executeClientAction(pa: AiPendingAction, actionId: string, epoch: number): Promise<boolean> {
  if (pa.mutation === 'CLIENT:publish_free_decision') {
    await executePublishFreeDecision(pa, actionId, epoch);
    return epoch === aiStore.storeEpoch;
  }
  if (pa.mutation === 'CLIENT:vote_council_decision') {
    await executeVoteCouncilDecision(pa, epoch);
    return epoch === aiStore.storeEpoch;
  }
  if (pa.mutation === 'CLIENT:authorize_council_decision') {
    await executeAuthorizeCouncilDecision(pa, epoch);
    return epoch === aiStore.storeEpoch;
  }
  return false;
}

async function syncConfirmedAction(
  msg: AiMessage,
  actionId: string,
  approve: boolean,
  clientExecuted: boolean,
  epoch: number
): Promise<void> {
  const sessionId = msg.sessionId || aiStore.activeSessionId || '';
  try {
    await aiStore.confirmAction(sessionId, msg.id, actionId, approve);
  } catch (confirmErr: unknown) {
    if (epoch !== aiStore.storeEpoch) return;
    if (clientExecuted) {
      const errMsg = confirmErr instanceof Error ? confirmErr.message : String(confirmErr);
      aiStore.markActionConfirmedLocally(sessionId, msg.id, actionId, errMsg);
    }
    throw confirmErr;
  }
}

async function runConfirmFlow(
  msg: AiMessage,
  pa: AiPendingAction,
  actionId: string,
  approve: boolean,
  epoch: number
): Promise<void> {
  if (approve && isClientActionDone(pa)) {
    await syncConfirmedAction(msg, actionId, true, true, epoch);
    return;
  }
  let clientExecuted = false;
  if (approve) {
    clientExecuted = await executeClientAction(pa, actionId, epoch);
    if (epoch !== aiStore.storeEpoch) return;
    if (clientExecuted) markClientActionDone(actionId);
  }
  await syncConfirmedAction(msg, actionId, approve, clientExecuted, epoch);
}

async function onConfirmAction(msg: AiMessage, approve: boolean) {
  const pa = msg.pendingAction;
  const actionId = pa?.actionId;
  if (!pa || !actionId || confirmingActionId.value) return;

  const epoch = aiStore.storeEpoch;
  confirmingActionId.value = actionId;
  aiStore.errorText = null;
  try {
    await runConfirmFlow(msg, pa, actionId, approve, epoch);
  } catch (err: unknown) {
    if (epoch !== aiStore.storeEpoch) return;
    if ((err as { code?: string })?.code === DECLINED_BY_MEMBER) return;
    aiStore.errorText = err instanceof Error ? err.message : String(err);
  } finally {
    if (epoch === aiStore.storeEpoch) confirmingActionId.value = null;
  }
}

function extractMutationOpName(mutation: string): string {
  const match = /^\s*(?:mutation|query)?\s*(?:\w+\s*)?(?:\([^)]*\))?\s*\{\s*(\w+)/.exec(mutation);
  return match?.[1] || mutation.slice(0, 80);
}

type ActionParamRow = { label: string; value: string; mono?: boolean };

function formatVoteCouncilParams(vars: Record<string, unknown>): ActionParamRow[] {
  const decisionId = vars.decision_id !== undefined ? `#${String(vars.decision_id)}` : '—';
  const vote = String(vars.vote ?? 'for').toLowerCase();
  return [
    { label: t('aiAssistant.action.paramDecisionId'), value: decisionId, mono: true },
    {
      label: t('aiAssistant.action.paramVote'),
      value: vote === 'against' ? t('aiAssistant.action.voteAgainst') : t('aiAssistant.action.voteFor'),
    },
  ];
}

function formatFreeDecisionParams(vars: Record<string, unknown>): ActionParamRow[] {
  const rows: ActionParamRow[] = [];
  if (vars.title) rows.push({ label: t('aiAssistant.action.paramTitle'), value: String(vars.title) });
  if (vars.question) rows.push({ label: t('aiAssistant.action.paramQuestion'), value: String(vars.question) });
  if (vars.decision) rows.push({ label: t('aiAssistant.action.paramDecision'), value: String(vars.decision) });
  return rows;
}

function formatGqlMutationParams(pa: AiPendingAction, vars: Record<string, unknown>): ActionParamRow[] {
  const rows: ActionParamRow[] = [
    { label: t('aiAssistant.action.paramOperation'), value: extractMutationOpName(pa.mutation), mono: true },
  ];
  if (Object.keys(vars).length > 0) {
    rows.push({ label: t('aiAssistant.action.paramVariables'), value: JSON.stringify(vars), mono: true });
  }
  return rows;
}

function actionStructuredParams(pa: AiPendingAction): ActionParamRow[] {
  const vars = (pa.variables ?? {}) as Record<string, unknown>;
  if (pa.mutation === 'CLIENT:vote_council_decision') return formatVoteCouncilParams(vars);
  if (pa.mutation === 'CLIENT:authorize_council_decision') {
    const decisionId = vars.decision_id !== undefined ? `#${String(vars.decision_id)}` : '—';
    return [{ label: t('aiAssistant.action.paramDecisionId'), value: decisionId, mono: true }];
  }
  if (pa.mutation === 'CLIENT:publish_free_decision') return formatFreeDecisionParams(vars);
  if (!pa.mutation.startsWith('CLIENT:')) return formatGqlMutationParams(pa, vars);
  return [];
}

function actionConfirmLabel(mutation: string): string {
  if (mutation === 'CLIENT:publish_free_decision') return t('aiAssistant.action.confirmPublishFreeDecision');
  if (mutation === 'CLIENT:vote_council_decision') return t('aiAssistant.action.confirmVoteCouncil');
  if (mutation === 'CLIENT:authorize_council_decision') return t('aiAssistant.action.confirmAuthorizeCouncil');
  if (mutation.startsWith('CLIENT:')) return t('aiAssistant.action.confirmClientDefault');
  return t('aiAssistant.action.confirmDefault');
}

function actionStatusVariant(status: string) {
  if (status === 'confirmed') return 'pos';
  if (status === 'failed') return 'neg';
  if (status === 'cancelled') return 'neutral';
  return 'warn';
}

function actionStatusLabel(status: string) {
  if (status === 'confirmed') return t('aiAssistant.action.statusConfirmed');
  if (status === 'failed') return t('aiAssistant.action.statusFailed');
  if (status === 'cancelled') return t('aiAssistant.action.statusCancelled');
  return t('aiAssistant.action.statusPending');
}

function pickSupportedAudioMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  return ['audio/webm', 'audio/ogg', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
}

function appendTranscribedText(text: string): void {
  if (!text) return;
  draft.value = draft.value ? `${draft.value} ${text}` : text;
  void nextTick(() => autoResizeTextarea());
}

async function runVoiceTranscription(
  blob: Blob,
  duration: number,
  resolvedMime: string,
  epoch: number,
  isSessionActive: () => boolean
): Promise<boolean> {
  const base64 = await blobToBase64(blob);
  if (epoch !== aiStore.storeEpoch || !isSessionActive()) return false;
  const res = await aiAssistantApi.transcribeVoice(base64, duration, resolvedMime);
  if (epoch !== aiStore.storeEpoch || !isSessionActive()) return false;
  appendTranscribedText(res.text);
  return sendAfterTranscribe;
}

async function transcribeVoice(
  blob: Blob,
  duration: number,
  resolvedMime: string,
  isSessionActive: () => boolean
): Promise<void> {
  if (blob.size === 0 || !isSessionActive()) {
    sendAfterTranscribe = false;
    return;
  }
  const epoch = aiStore.storeEpoch;
  transcribing.value = true;
  let shouldSend = false;
  try {
    shouldSend = await runVoiceTranscription(blob, duration, resolvedMime, epoch, isSessionActive);
  } catch (err: unknown) {
    if (epoch === aiStore.storeEpoch) {
      aiStore.errorText = err instanceof Error ? err.message : String(err);
    }
  } finally {
    sendAfterTranscribe = false;
    if (epoch === aiStore.storeEpoch) transcribing.value = false;
  }
  if (shouldSend && epoch === aiStore.storeEpoch && draft.value.trim()) {
    await onSend();
  }
}

function setupRecorderSession(
  stream: MediaStream,
  maxSec: number,
  isSessionActive: () => boolean
): void {
  const supportedMime = pickSupportedAudioMime();
  const recorder = supportedMime ? new MediaRecorder(stream, { mimeType: supportedMime }) : new MediaRecorder(stream);
  const resolvedMime = supportedMime || recorder.mimeType || 'audio/webm';
  mediaRecorder = recorder;
  recordChunks = [];
  recordSeconds.value = 0;
  recordStartedAt = Date.now();
  recording.value = true;

  // timing: ui — обновление счётчика длительности записи голоса
  recordTimer = setInterval(() => {
    recordSeconds.value = Math.floor((Date.now() - recordStartedAt) / 1000);
    if (recordSeconds.value >= maxSec) mediaRecorder?.stop();
  }, 500);

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) recordChunks.push(e.data);
  };
  recorder.onstop = async () => {
    recording.value = false;
    if (recordTimer) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
    stream.getTracks().forEach((tr) => tr.stop());
    activeStream = null;
    mediaRecorder = null;

    const chunks = recordChunks;
    recordChunks = [];
    if (!isSessionActive()) {
      sendAfterTranscribe = false;
      return;
    }
    const duration = Math.min(maxSec, Math.max(1, (Date.now() - recordStartedAt) / 1000));
    const blob = new Blob(chunks, { type: resolvedMime });
    await transcribeVoice(blob, duration, resolvedMime, isSessionActive);
  };
  recorder.start();
}

function cleanupFailedVoiceStart(stream: MediaStream | null, err: unknown): void {
  if (stream) stream.getTracks().forEach((tr) => tr.stop());
  activeStream = null;
  mediaRecorder = null;
  recording.value = false;
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
  aiStore.errorText = err instanceof Error ? err.message : t('aiAssistant.chat.noMicAccess');
}

async function onToggleVoice() {
  if (recording.value) {
    sendAfterTranscribe = false;
    mediaRecorder?.stop();
    return;
  }
  if (startingVoice.value || transcribing.value || aiStore.sending) return;

  const sessionToken = ++voiceSessionToken;
  let discarded = false;
  invalidateActiveVoice = () => {
    discarded = true;
  };
  const isSessionActive = () => !discarded && sessionToken === voiceSessionToken;

  startingVoice.value = true;
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!isSessionActive() || !aiStore.drawerOpen) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    activeStream = stream;
    const maxSec = aiStore.access?.voiceMaxDurationSec || 120;
    setupRecorderSession(stream, maxSec, isSessionActive);
  } catch (err: unknown) {
    cleanupFailedVoiceStart(stream, err);
  } finally {
    startingVoice.value = false;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function onWindowKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && aiStore.drawerOpen && aiStore.expanded && !signDialog.value) {
    onCloseAll();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  cancelVoiceRecording();
});
</script>

<style scoped>
.ai-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--p-canvas);
}

/* Компактная шапка панели */
.ai-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  padding: var(--p-2) var(--p-3);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface);
}
.ai-session-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  flex: 1 1 auto;
  gap: var(--p-2);
  min-width: 0;
  height: 30px;
  padding: 0 var(--p-2);
  border: 1px solid transparent;
  border-radius: var(--p-r-sm);
  background: transparent;
  color: var(--p-ink);
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.ai-session-trigger:hover {
  background: var(--p-surface-2);
  border-color: var(--p-line);
}
.ai-session-trigger__title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ai-session-menu {
  min-width: 340px;
  max-width: 440px;
}
.ai-session-menu__title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--p-fs-body-sm, 13px);
}
.ai-topbar__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}

/* Единые аккуратные иконки-кнопки */
.ai-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--p-1);
  min-width: 30px;
  height: 30px;
  padding: 0 var(--p-1);
  border: 1px solid transparent;
  border-radius: var(--p-r-sm);
  background: transparent;
  color: var(--p-ink-2);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.ai-icon-btn:hover {
  background: var(--p-surface-2);
  color: var(--p-ink);
}
.ai-icon-btn--active {
  background: var(--p-primary-soft);
  color: var(--p-primary);
}
.ai-icon-btn--rec {
  background: var(--p-neg-soft);
  color: var(--p-neg);
  padding: 0 var(--p-2);
}
.ai-icon-btn--xs {
  min-width: 24px;
  height: 24px;
}
.ai-rec-timer {
  font-size: var(--p-fs-meta);
  font-family: var(--p-mono);
}

/* Память */
.ai-memories {
  padding: var(--p-3);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface-2);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}
.ai-memories--fs {
  padding: var(--p-3) var(--p-6);
}
.ai-memories__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--p-fs-meta);
  font-weight: 600;
  color: var(--p-ink-2);
}
.ai-memories__empty {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}
.ai-memories__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink);
}

/* Область сообщений */
.ai-messages {
  flex: 1;
  overflow-y: auto;
  padding: var(--p-4);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}
.ai-messages--fs {
  padding: var(--p-6) var(--p-5);
}

/* Приветственный экран с быстрыми подсказками */
.ai-welcome {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: var(--p-5) var(--p-2);
}
.ai-welcome--fs {
  padding-top: var(--p-8);
}
.ai-welcome__badge {
  width: 44px;
  height: 44px;
  border-radius: var(--p-r-md);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: var(--p-3);
}
.ai-welcome__title {
  font-size: var(--p-fs-h2, 18px);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-welcome__sub {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
  max-width: 340px;
  margin-top: var(--p-1);
  line-height: 1.45;
}
.ai-welcome__prompts {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  width: 100%;
  max-width: 380px;
  margin-top: var(--p-5);
}
.ai-prompt-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  width: 100%;
  padding: var(--p-2) var(--p-3);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  color: var(--p-ink);
  font-size: var(--p-fs-body-sm, 13px);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.ai-prompt-chip:hover {
  border-color: var(--p-primary-line);
  background: var(--p-surface-2);
}
.ai-prompt-chip .q-icon {
  color: var(--p-ink-3);
  flex-shrink: 0;
}

/* Сообщения: стиль Claude / Linear (без лишних рамок у ответа агента) */
.ai-turn {
  display: flex;
  gap: var(--p-3);
  width: 100%;
}
.ai-turn--user {
  justify-content: flex-end;
}
.ai-turn--user .ai-turn__body {
  max-width: 82%;
  padding: var(--p-2) var(--p-3);
  border-radius: var(--p-r-md);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  color: var(--p-ink);
}
.ai-turn--assistant .ai-turn__body {
  flex: 1;
  min-width: 0;
}
.ai-turn__avatar {
  width: 26px;
  height: 26px;
  border-radius: var(--p-r-pill);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 2px;
}
.ai-turn__text {
  font-size: var(--p-fs-body);
  line-height: 1.55;
  color: var(--p-ink);
  word-break: break-word;
}
.ai-turn__text :deep(code) {
  font-family: var(--p-mono);
  font-size: 0.88em;
  padding: 1px 5px;
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
}
.ai-turn__text :deep(a) {
  color: var(--p-primary);
  text-decoration: underline;
}
.ai-turn__cost {
  margin-top: var(--p-1);
  font-size: var(--p-fs-meta);
  font-family: var(--p-mono);
  color: var(--p-ink-3);
}

.ai-steps {
  margin-bottom: var(--p-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
.ai-steps summary {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  cursor: pointer;
}
.ai-steps ul {
  margin: var(--p-1) 0 0 var(--p-4);
  padding: 0;
}

.ai-thinking {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
  margin-bottom: var(--p-1);
}

/* Карточка подтверждения мутации */
.ai-action {
  margin-top: var(--p-3);
  padding: var(--p-3);
  border-radius: var(--p-r-md);
  border: 1px solid var(--p-line-1);
  background: var(--p-surface);
}
.ai-action__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-2);
}
.ai-action__title {
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-action__summary {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink);
  margin-bottom: var(--p-2);
}
.ai-action__params {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--p-2);
  margin-bottom: var(--p-3);
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
}
.ai-action__param {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-1);
  font-size: var(--p-fs-meta);
  line-height: 1.4;
}
.ai-action__param-label {
  color: var(--p-ink-2);
  font-weight: 500;
}
.ai-action__param-val {
  color: var(--p-ink);
  word-break: break-word;
}
.ai-action__error {
  font-size: var(--p-fs-meta);
  color: var(--p-neg);
  margin-bottom: var(--p-2);
}
.ai-action__buttons {
  display: flex;
  gap: var(--p-2);
}

/* Монолитная капсула ввода */
.ai-composer-wrap {
  padding: var(--p-3);
  background: var(--p-canvas);
}
.ai-composer-wrap--fs {
  padding: var(--p-3) var(--p-5) var(--p-5);
}
.ai-composer {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-lg);
  background: var(--p-surface);
  padding: var(--p-3) var(--p-3) var(--p-2);
  transition: border-color 0.15s ease;
}
.ai-composer--focused {
  border-color: var(--p-primary-line);
}
.ai-composer__textarea {
  width: 100%;
  min-height: 24px;
  max-height: 160px;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--p-ink);
  font-family: var(--p-sans);
  font-size: var(--p-fs-body);
  line-height: 1.5;
  padding: 0;
}
.ai-composer__textarea::placeholder {
  color: var(--p-ink-3);
}
.ai-composer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-top: var(--p-2);
}
.ai-composer__meta {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}
.ai-composer__btns {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}
.ai-send-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: var(--p-r-pill);
  background: var(--p-primary);
  color: var(--p-ink-on-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: opacity 0.15s ease, background-color 0.15s ease;
}
.ai-send-btn:hover:not(:disabled) {
  background: var(--p-primary-hover);
}
.ai-send-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

/* Полноэкранный режим */
.ai-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 5500;
  display: flex;
  background: var(--p-canvas);
  outline: none;
}
.ai-fs-sidebar {
  width: 260px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--p-line);
  background: var(--p-surface);
}
.ai-fs-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--p-3) var(--p-3) var(--p-3) var(--p-4);
  border-bottom: 1px solid var(--p-line);
}
.ai-fs-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
}
.ai-fs-brand__icon {
  width: 26px;
  height: 26px;
  border-radius: var(--p-r-sm);
  background: var(--p-primary-soft);
  color: var(--p-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ai-fs-brand__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-fs-sidebar__list {
  flex: 1;
  overflow-y: auto;
  padding: var(--p-2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-fs-session {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  padding: var(--p-2) var(--p-3);
  border-radius: var(--p-r-sm);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.ai-fs-session:hover {
  background: var(--p-surface-2);
  color: var(--p-ink);
}
.ai-fs-session--active {
  background: var(--p-primary-soft);
  color: var(--p-primary);
  font-weight: 500;
}
.ai-fs-session__title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ai-fs-session__del {
  opacity: 0;
}
.ai-fs-session:hover .ai-fs-session__del {
  opacity: 1;
}
.ai-fs-sidebar__foot {
  padding: var(--p-2);
  border-top: 1px solid var(--p-line);
}
.ai-fs-mem-btn {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  width: 100%;
  padding: var(--p-2) var(--p-3);
  border: none;
  border-radius: var(--p-r-sm);
  background: transparent;
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  cursor: pointer;
}
.ai-fs-mem-btn:hover,
.ai-fs-mem-btn--active {
  background: var(--p-surface-2);
  color: var(--p-ink);
}

.ai-fs-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.ai-fs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--p-3) var(--p-5);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface);
}
.ai-fs-header__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-fs-header__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}
.ai-fs-container {
  width: 100%;
  max-width: 780px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

@media (max-width: 768px) {
  .ai-fs-sidebar {
    display: none;
  }
}

.sign-head {
  display: flex;
  align-items: center;
  gap: var(--p-3);
}
.sign-head__mark {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: var(--p-8);
  height: var(--p-8);
  border-radius: var(--p-r-pill);
  background: var(--p-primary-soft);
  color: var(--p-primary);
}
.sign-head__title {
  font-size: var(--p-fs-h2);
  font-weight: 600;
  letter-spacing: var(--p-ls-h2);
  color: var(--p-ink);
}
.sign-sheet {
  display: flex;
  justify-content: center;
}
.sign-sheet__page {
  width: 100%;
  height: calc(100vh - 260px);
  min-height: 360px;
  border: none;
  background: var(--p-surface);
}

/* GFM Markdown внутри сообщений ассистента */
.ai-turn__text :deep(.ai-md-p) {
  margin: 0 0 var(--p-2);
}
.ai-turn__text :deep(.ai-md-p:last-child) {
  margin-bottom: 0;
}
.ai-turn__text :deep(.ai-md-h) {
  margin: var(--p-3) 0 var(--p-1);
  font-weight: 600;
  color: var(--p-ink);
  line-height: 1.35;
}
.ai-turn__text :deep(.ai-md-h--1) {
  font-size: var(--p-fs-h2);
}
.ai-turn__text :deep(.ai-md-h--2) {
  font-size: var(--p-fs-h3, 15px);
}
.ai-turn__text :deep(.ai-md-h--3),
.ai-turn__text :deep(.ai-md-h--4) {
  font-size: var(--p-fs-body);
}
.ai-turn__text :deep(.ai-md-list) {
  margin: var(--p-1) 0 var(--p-2);
  padding-left: var(--p-5);
}
.ai-turn__text :deep(.ai-md-list li) {
  margin-bottom: var(--p-1);
}
.ai-turn__text :deep(.ai-md-quote) {
  margin: var(--p-2) 0;
  padding: var(--p-2) var(--p-3);
  border-left: 3px solid var(--p-primary);
  background: var(--p-surface-2);
  border-radius: 0 var(--p-r-sm) var(--p-r-sm) 0;
  color: var(--p-ink-2);
}
.ai-turn__text :deep(.ai-md-pre) {
  margin: var(--p-2) 0;
  padding: var(--p-3);
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  overflow-x: auto;
  font-size: var(--p-fs-caption, 12px);
  line-height: 1.5;
}
.ai-turn__text :deep(.ai-md-pre code) {
  background: transparent;
  padding: 0;
}
.ai-turn__text :deep(.ai-md-hr) {
  border: none;
  border-top: 1px solid var(--p-line);
  margin: var(--p-3) 0;
}
.ai-turn__text :deep(.ai-md-table-wrap) {
  width: 100%;
  overflow-x: auto;
  margin: var(--p-2) 0 var(--p-3);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
}
.ai-turn__text :deep(.ai-md-table) {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--p-fs-body-sm, 13px);
  line-height: 1.45;
}
.ai-turn__text :deep(.ai-md-table th) {
  background: var(--p-surface-2);
  color: var(--p-ink-2);
  font-weight: 600;
  padding: var(--p-2) var(--p-3);
  border-bottom: 1px solid var(--p-line);
  white-space: nowrap;
}
.ai-turn__text :deep(.ai-md-table td) {
  padding: var(--p-2) var(--p-3);
  border-bottom: 1px solid var(--p-line);
  color: var(--p-ink);
  vertical-align: top;
}
.ai-turn__text :deep(.ai-md-table td:first-child) {
  white-space: nowrap;
}
.ai-turn__text :deep(.ai-md-table tbody tr:last-child td) {
  border-bottom: none;
}
.ai-turn__text :deep(.ai-md-table tbody tr:hover) {
  background: var(--p-surface-2);
}
</style>
