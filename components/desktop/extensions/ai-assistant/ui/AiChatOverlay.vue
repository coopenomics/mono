<template lang="pug">
//- Режим 1: Правая выдвижная панель (по умолчанию)
DetailsDrawer(
  v-if='!aiStore.expanded',
  v-model='aiStore.drawerOpen',
  title='Персональный помощник',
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
                  title='Удалить диалог',
                  @click.stop='aiStore.deleteSession(s.id)'
                )
                  q-icon(name='delete_outline', size='14px')

      .ai-topbar__actions
        button.ai-icon-btn(
          type='button',
          title='Новый диалог',
          @click='aiStore.createNewSession()'
        )
          q-icon(name='edit_square', size='16px')
        button.ai-icon-btn(
          type='button',
          :class='{ "ai-icon-btn--active": showMemories }',
          title='Память помощника',
          @click='onToggleMemories'
        )
          q-icon(name='psychology', size='17px')
        button.ai-icon-btn(
          type='button',
          title='Развернуть на весь экран',
          @click='aiStore.expanded = true'
        )
          q-icon(name='open_in_full', size='16px')

    //- Выдвижная панель памяти
    .ai-memories(v-if='showMemories')
      .ai-memories__head
        span Память о вас ({{ memories.length }}/10)
        button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='showMemories = false')
          q-icon(name='close', size='14px')
      .ai-memories__empty(v-if='memories.length === 0')
        | Попросите помощника запомнить ваши предпочтения — они сохранятся в этом списке.
      .ai-memories__item(v-for='m in memories', :key='m.id')
        span {{ m.fact }}
        button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='onDeleteMemory(m.id)')
          q-icon(name='close', size='13px')

    //- Лента сообщений
    .ai-messages(ref='messagesEl')
      .ai-welcome(v-if='aiStore.messages.length === 0 && !aiStore.sending')
        .ai-welcome__badge
          q-icon(name='auto_awesome', size='22px')
        .ai-welcome__title Чем помочь?
        .ai-welcome__sub Спросите о пайщиках, документах, проектах или поручите действие с подтверждением.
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
                span Действия помощника ({{ msg.toolCalls.length }})
              ul
                li(v-for='(step, idx) in msg.toolCalls', :key='idx') {{ step.status }}

            .ai-turn__text(v-html='renderMarkdown(msg.content)')

            //- Карточка подтверждения мутации
            .ai-action(v-if='msg.pendingAction')
              .ai-action__head
                span.ai-action__title Предлагаемое действие
                BaseBadge(:variant='actionStatusVariant(msg.pendingAction.status)')
                  | {{ actionStatusLabel(msg.pendingAction.status) }}
              .ai-action__summary {{ msg.pendingAction.summary }}
              .ai-action__error(v-if='msg.pendingAction.error') {{ msg.pendingAction.error }}
              .ai-action__buttons(v-if='msg.pendingAction.status === "pending"')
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
                ) Отмена

            .ai-turn__cost(v-if='msg.role === "assistant" && msg.costRub > 0')
              | {{ msg.costRub.toFixed(4) }} ₽

        //- Живой индикатор размышлений и стриминга
        .ai-turn.ai-turn--assistant(v-if='aiStore.sending || aiStore.thinking || aiStore.streamingText')
          .ai-turn__avatar
            q-icon(name='auto_awesome', size='14px')
          .ai-turn__body
            .ai-thinking(v-if='aiStore.sending || aiStore.thinking')
              q-spinner(size='13px', color='primary')
              span {{ aiStore.toolSteps.length ? aiStore.toolSteps[aiStore.toolSteps.length - 1] : 'Думает…' }}
            .ai-turn__text(v-if='aiStore.streamingText', v-html='renderMarkdown(aiStore.streamingText)')

      BaseBanner.q-mt-sm(v-if='aiStore.errorText', variant='neg') {{ aiStore.errorText }}

    //- Монолитная капсула ввода (стиль Claude / Linear / ChatGPT)
    .ai-composer-wrap
      .ai-composer(:class='{ "ai-composer--focused": composerFocused }')
        textarea.ai-composer__textarea(
          ref='textareaEl',
          v-model='draft',
          rows='1',
          placeholder='Напишите сообщение…',
          :disabled='aiStore.sending',
          @focus='composerFocused = true',
          @blur='composerFocused = false',
          @input='autoResizeTextarea',
          @keydown.enter.exact.prevent='onSend'
        )
        .ai-composer__bar
          span.ai-composer__meta {{ quotaLabel || 'Enter — отправить · Shift+Enter — перенос' }}
          .ai-composer__btns
            button.ai-icon-btn(
              v-if='aiStore.access?.voiceEnabled',
              type='button',
              :class='{ "ai-icon-btn--rec": recording }',
              :disabled='aiStore.sending || transcribing',
              :title='recording ? "Остановить запись" : "Голосовой ввод"',
              @click='onToggleVoice'
            )
              q-icon(:name='recording ? "stop" : "mic"', size='17px')
              span.ai-rec-timer(v-if='recording') {{ recordSeconds }}с
            button.ai-send-btn(
              type='button',
              :disabled='(!draft.trim() && !recording) || aiStore.sending || transcribing',
              :title='recording ? "Остановить запись и отправить" : "Отправить"',
              @click='onSend'
            )
              q-icon(name='arrow_upward', size='16px')

//- Режим 2: Полноэкранный диалог (как ChatGPT / Claude / Linear)
Teleport(to='body')
  .ai-fullscreen(v-if='aiStore.drawerOpen && aiStore.expanded', @keydown.esc='onCloseAll')
    //- Левая колонка истории диалогов
    aside.ai-fs-sidebar
      .ai-fs-sidebar__head
        .ai-fs-brand
          span.ai-fs-brand__icon
            q-icon(name='auto_awesome', size='16px')
          span.ai-fs-brand__title Помощник
        button.ai-icon-btn(
          type='button',
          title='Новый диалог',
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
            title='Удалить диалог',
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
          span Память о вас

    //- Основная область чата
    main.ai-fs-main
      header.ai-fs-header
        .ai-fs-header__title {{ activeSessionTitle }}
        .ai-fs-header__actions
          button.ai-icon-btn(
            type='button',
            title='Свернуть в боковую панель',
            @click='aiStore.expanded = false'
          )
            q-icon(name='close_fullscreen', size='17px')
          button.ai-icon-btn(
            type='button',
            title='Закрыть',
            @click='onCloseAll'
          )
            q-icon(name='close', size='18px')

      .ai-memories.ai-memories--fs(v-if='showMemories')
        .ai-memories__head
          span Память о вас ({{ memories.length }}/10)
          button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='showMemories = false')
            q-icon(name='close', size='14px')
        .ai-memories__empty(v-if='memories.length === 0')
          | Попросите помощника запомнить ваши предпочтения — они сохранятся в этом списке.
        .ai-memories__item(v-for='m in memories', :key='m.id')
          span {{ m.fact }}
          button.ai-icon-btn.ai-icon-btn--xs(type='button', @click='onDeleteMemory(m.id)')
            q-icon(name='close', size='13px')

      .ai-messages.ai-messages--fs(ref='fsMessagesEl')
        .ai-fs-container
          .ai-welcome.ai-welcome--fs(v-if='aiStore.messages.length === 0 && !aiStore.sending')
            .ai-welcome__badge
              q-icon(name='auto_awesome', size='24px')
            .ai-welcome__title Чем помочь?
            .ai-welcome__sub Спросите о пайщиках, документах, проектах или поручите действие с подтверждением.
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
                    span Действия помощника ({{ msg.toolCalls.length }})
                  ul
                    li(v-for='(step, idx) in msg.toolCalls', :key='idx') {{ step.status }}

                .ai-turn__text(v-html='renderMarkdown(msg.content)')

                .ai-action(v-if='msg.pendingAction')
                  .ai-action__head
                    span.ai-action__title Предлагаемое действие
                    BaseBadge(:variant='actionStatusVariant(msg.pendingAction.status)')
                      | {{ actionStatusLabel(msg.pendingAction.status) }}
                  .ai-action__summary {{ msg.pendingAction.summary }}
                  .ai-action__error(v-if='msg.pendingAction.error') {{ msg.pendingAction.error }}
                  .ai-action__buttons(v-if='msg.pendingAction.status === "pending"')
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
                    ) Отмена

                .ai-turn__cost(v-if='msg.role === "assistant" && msg.costRub > 0')
                  | {{ msg.costRub.toFixed(4) }} ₽

            .ai-turn.ai-turn--assistant(v-if='aiStore.sending || aiStore.thinking || aiStore.streamingText')
              .ai-turn__avatar
                q-icon(name='auto_awesome', size='14px')
              .ai-turn__body
                .ai-thinking(v-if='aiStore.thinking')
                  q-spinner(size='13px', color='primary')
                  span {{ aiStore.toolSteps.length ? aiStore.toolSteps[aiStore.toolSteps.length - 1] : 'Думает…' }}
                .ai-turn__text(v-if='aiStore.streamingText', v-html='renderMarkdown(aiStore.streamingText)')

          BaseBanner.q-mt-sm(v-if='aiStore.errorText', variant='neg') {{ aiStore.errorText }}

      .ai-composer-wrap.ai-composer-wrap--fs
        .ai-fs-container
          .ai-composer(:class='{ "ai-composer--focused": composerFocused }')
            textarea.ai-composer__textarea(
              ref='fsTextareaEl',
              v-model='draft',
              rows='1',
              placeholder='Напишите сообщение…',
              :disabled='aiStore.sending',
              @focus='composerFocused = true',
              @blur='composerFocused = false',
              @input='autoResizeTextarea',
              @keydown.enter.exact.prevent='onSend'
            )
            .ai-composer__bar
              span.ai-composer__meta {{ quotaLabel || 'Enter — отправить · Shift+Enter — перенос' }}
              .ai-composer__btns
                button.ai-icon-btn(
                  v-if='aiStore.access?.voiceEnabled',
                  type='button',
                  :class='{ "ai-icon-btn--rec": recording }',
                  :disabled='aiStore.sending || transcribing',
                  :title='recording ? "Остановить запись" : "Голосовой ввод"',
                  @click='onToggleVoice'
                )
                  q-icon(:name='recording ? "stop" : "mic"', size='17px')
                  span.ai-rec-timer(v-if='recording') {{ recordSeconds }}с
                button.ai-send-btn(
                  type='button',
                  :disabled='(!draft.trim() && !recording) || aiStore.sending || transcribing',
                  :title='recording ? "Остановить запись и отправить" : "Отправить"',
                  @click='onSend'
                )
                  q-icon(name='arrow_upward', size='16px')

//- Универсальное окно подписи документа (канон IsolatedAppFrame)
BaseDialog(v-model='signDialog', size='xl', canvas)
  template(#head)
    .sign-head
      .sign-head__mark
        q-icon(name='draw', size='20px')
      span.sign-head__title Подпишите документ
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
    BaseButton(variant='primary', :loading='signing', @click='confirmSign') Подписать документ
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseDialog,
  DECLINED_BY_MEMBER,
  DetailsDrawer,
} from '@coopenomics/ui-kit';
import { aiAssistantApi, type AiMessage } from '../api/aiAssistantApi';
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
    prev.reject(Object.assign(new Error('Подпись отменена пайщиком'), { code: DECLINED_BY_MEMBER }));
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
  if (!pendingDocument.value || !pendingSign) return;
  signing.value = true;
  signError.value = '';
  try {
    const signed = await signDocument(pendingDocument.value, sessionStore.username);
    const done = pendingSign;
    pendingSign = null;
    pendingDocument.value = null;
    signDialog.value = false;
    done.resolve(signed);
  } catch (e: unknown) {
    signError.value = e instanceof Error ? e.message : 'Не удалось подписать документ';
  } finally {
    signing.value = false;
  }
}

const recording = ref(false);
const transcribing = ref(false);
const recordSeconds = ref(0);
let mediaRecorder: MediaRecorder | null = null;
let recordChunks: Blob[] = [];
let recordTimer: ReturnType<typeof setInterval> | null = null;
let recordStartedAt = 0;
let sendAfterTranscribe = false;

const activeSessionTitle = computed(() => {
  const found = aiStore.sessions.find((s) => s.id === aiStore.activeSessionId);
  return found?.title || 'Новый диалог';
});

const quickPrompts = computed(() => {
  const role = aiStore.access?.roleGroup;
  if (role === 'chairman' || role === 'council') {
    return [
      'Какие решения совета сейчас ждут голосования?',
      'Покажи сводку по пайщикам кооператива',
      'Какие программы активны в кооперативе?',
    ];
  }
  return [
    'Покажи мои паевые взносы и баланс кошелька',
    'Какие документы и заявления я подписывал?',
    'В каких программах кооператива я участвую?',
  ];
});

const quotaLabel = computed(() => {
  const a = aiStore.access;
  if (!a || a.isFreeModel) return '';
  if (a.dailyLimitRub && a.dailyLimitRub > 0) {
    return `Лимит на день: ${(a.dailySpentRub ?? 0).toFixed(2)} / ${a.dailyLimitRub} ₽`;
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

function onCloseAll() {
  aiStore.expanded = false;
  aiStore.closeChat();
}

async function onToggleMemories() {
  showMemories.value = !showMemories.value;
  if (showMemories.value) {
    memories.value = await aiAssistantApi.listUserMemories();
  }
}

async function onDeleteMemory(id: string) {
  await aiAssistantApi.deleteUserMemory(id);
  memories.value = memories.value.filter((m) => m.id !== id);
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
  draft.value = '';
  void nextTick(() => autoResizeTextarea());
  const pageContext = `${route.path}${route.meta?.title ? ` (${String(route.meta.title)})` : ''}`;
  await aiStore.sendMessage(text, pageContext);
}

async function onConfirmAction(msg: AiMessage, approve: boolean) {
  const pa = msg.pendingAction;
  const actionId = pa?.actionId;
  if (!pa || !actionId || confirmingActionId.value) return;
  confirmingActionId.value = actionId;
  aiStore.errorText = null;
  try {
    if (approve && pa.mutation === 'CLIENT:publish_free_decision') {
      const vars = (pa.variables ?? {}) as Record<string, unknown>;
      const title = String(vars.title ?? '').trim();
      const normalizedTitle = title ? title.substring(0, 200) : undefined;
      const {
        createProjectInput,
        createProjectOfFreeDecision,
        generateProjectDocumentOfFreeDecision,
        publishProjectOfFreeDecision,
      } = useCreateProjectOfFreeDecision();
      createProjectInput.value = {
        title,
        question: String(vars.question ?? ''),
        decision: String(vars.decision ?? ''),
      };
      const createdProject = await createProjectOfFreeDecision();
      const generatedDocument = await generateProjectDocumentOfFreeDecision({
        coopname: systemStore.info.coopname,
        project_id: createdProject.id,
        username: sessionStore.username,
        title: normalizedTitle,
      });
      const signedDocument = await requestMemberSignature(generatedDocument as unknown as ZGeneratedDocument);
      await publishProjectOfFreeDecision({
        coopname: systemStore.info.coopname,
        document: signedDocument,
        meta: normalizedTitle ? JSON.stringify({ title: normalizedTitle }) : '',
        username: sessionStore.username,
      });
    } else if (approve && pa.mutation === 'CLIENT:vote_council_decision') {
      const vars = (pa.variables ?? {}) as Record<string, unknown>;
      const decisionId = Number(vars.decision_id);
      const vote = String(vars.vote ?? 'for').toLowerCase();
      if (!Number.isFinite(decisionId) || decisionId <= 0) {
        throw new Error('Не указан корректный номер вопроса повестки (decision_id)');
      }
      // Проверяем разблокировку ключа (поднимет системное окно PIN-кода, если ключ заперт)
      await globalStore.ensureSigningKey();
      if (vote === 'against') {
        const { voteAgainstDecision } = useVoteAgainstDecision();
        await voteAgainstDecision(decisionId);
      } else {
        const { voteForDecision } = useVoteForDecision();
        await voteForDecision(decisionId);
      }
    } else if (approve && pa.mutation === 'CLIENT:authorize_council_decision') {
      const vars = (pa.variables ?? {}) as Record<string, unknown>;
      const decisionId = Number(vars.decision_id);
      if (!Number.isFinite(decisionId) || decisionId <= 0) {
        throw new Error('Не указан корректный номер вопроса повестки');
      }
      const { decisions, loadDecisions, generateDecisionDocument } = useDecisionProcessor();
      if (!decisions.value.some((r) => Number(r.table?.id) === decisionId)) {
        await loadDecisions();
      }
      const row = decisions.value.find((r) => Number(r.table?.id) === decisionId);
      if (!row) {
        throw new Error(`Вопрос повестки #${decisionId} не найден`);
      }
      const generatedDocument = await generateDecisionDocument(row);
      const signedDocument = await requestMemberSignature(generatedDocument as unknown as ZGeneratedDocument);
      await authorizeDecisionApi.authorizeDecision({
        coopname: systemStore.info.coopname,
        chairman: sessionStore.username,
        decision_id: decisionId,
        document: signedDocument,
      });
    }
    await aiStore.confirmAction(msg.id, actionId, approve);
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === DECLINED_BY_MEMBER) {
      return;
    }
    aiStore.errorText = err instanceof Error ? err.message : String(err);
  } finally {
    confirmingActionId.value = null;
  }
}

function actionConfirmLabel(mutation: string): string {
  if (mutation === 'CLIENT:publish_free_decision') return 'Проверить и подписать';
  if (mutation === 'CLIENT:vote_council_decision') return 'Подписать голос ЭЦП';
  if (mutation === 'CLIENT:authorize_council_decision') return 'Проверить и утвердить';
  if (mutation.startsWith('CLIENT:')) return 'Подписать ЭЦП';
  return 'Подтвердить';
}

function actionStatusVariant(status: string) {
  if (status === 'confirmed') return 'pos';
  if (status === 'failed') return 'neg';
  if (status === 'cancelled') return 'neutral';
  return 'warn';
}

function actionStatusLabel(status: string) {
  if (status === 'confirmed') return 'Выполнено';
  if (status === 'failed') return 'Ошибка';
  if (status === 'cancelled') return 'Отменено';
  return 'Ожидает подтверждения';
}

async function onToggleVoice() {
  if (recording.value) {
    sendAfterTranscribe = false;
    mediaRecorder?.stop();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    recordChunks = [];
    recordSeconds.value = 0;
    recordStartedAt = Date.now();
    recording.value = true;

    const maxSec = aiStore.access?.voiceMaxDurationSec || 120;
    recordTimer = setInterval(() => {
      recordSeconds.value = Math.floor((Date.now() - recordStartedAt) / 1000);
      if (recordSeconds.value >= maxSec) mediaRecorder?.stop();
    }, 500);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      recording.value = false;
      if (recordTimer) {
        clearInterval(recordTimer);
        recordTimer = null;
      }
      stream.getTracks().forEach((t) => t.stop());

      const duration = Math.max(1, (Date.now() - recordStartedAt) / 1000);
      const blob = new Blob(recordChunks, { type: mimeType });
      transcribing.value = true;
      try {
        const base64 = await blobToBase64(blob);
        const res = await aiAssistantApi.transcribeVoice(base64, duration, mimeType);
        if (res.text) {
          draft.value = draft.value ? `${draft.value} ${res.text}` : res.text;
          void nextTick(() => autoResizeTextarea());
        }
      } catch (err: unknown) {
        sendAfterTranscribe = false;
        aiStore.errorText = err instanceof Error ? err.message : String(err);
      } finally {
        transcribing.value = false;
      }
      if (sendAfterTranscribe) {
        sendAfterTranscribe = false;
        if (draft.value.trim()) {
          await onSend();
        }
      }
    };

    mediaRecorder.start();
  } catch (err: unknown) {
    aiStore.errorText = err instanceof Error ? err.message : 'Нет доступа к микрофону';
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

onBeforeUnmount(() => {
  if (recordTimer) clearInterval(recordTimer);
  if (recording.value) mediaRecorder?.stop();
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
  margin-bottom: var(--p-3);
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
  color: var(--p-surface);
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
  z-index: 6000;
  display: flex;
  background: var(--p-canvas);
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
