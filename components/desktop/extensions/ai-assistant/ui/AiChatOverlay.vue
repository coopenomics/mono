<template lang="pug">
DetailsDrawer(
  v-model='aiStore.drawerOpen',
  title='@ai — Персональный помощник',
  :width='aiStore.expanded ? 980 : 500',
  :min-width='380',
  :max-width='1120',
  flush,
  resizable,
  storage-key='ai-assistant-chat-width'
)
  .ai-chat
    //- Верхняя панель сессий и управления размером
    .ai-chat__toolbar
      .ai-chat__session-select
        BaseSelect(
          :model-value='aiStore.activeSessionId',
          :options='sessionOptions',
          option-label='label',
          option-value='value',
          emit-value,
          map-options,
          dense,
          placeholder='Выберите диалог',
          @update:model-value='onSelectSession'
        )
      .ai-chat__toolbar-actions
        BaseButton(
          variant='secondary',
          size='sm',
          @click='aiStore.createNewSession()'
        )
          q-icon(name='add', size='16px')
          span.q-ml-xs Новый
        BaseButton(
          v-if='aiStore.activeSessionId',
          variant='ghost',
          size='sm',
          title='Удалить диалог',
          @click='onDeleteSession'
        )
          q-icon(name='delete_outline', size='16px')
        BaseButton(
          variant='ghost',
          size='sm',
          title='Память @ai о вас',
          @click='onToggleMemories'
        )
          q-icon(name='psychology', size='16px')
        BaseButton(
          variant='ghost',
          size='sm',
          :title='aiStore.expanded ? "Свернуть панель" : "Развернуть окно"',
          @click='aiStore.expanded = !aiStore.expanded'
        )
          q-icon(:name='aiStore.expanded ? "close_fullscreen" : "open_in_full"', size='16px')

    //- Выдвижная секция долговременной памяти пайщика
    .ai-chat__memories(v-if='showMemories')
      .row.items-center.justify-between.q-mb-xs
        span.text-caption.text-weight-medium Долговременная память ({{ memories.length }}/10)
        BaseButton(variant='ghost', size='sm', @click='showMemories = false')
          q-icon(name='close', size='14px')
      .text-caption.t-muted(v-if='memories.length === 0')
        | Пока пусто. Попросите @ai запомнить ваши предпочтения.
      .ai-memory-item(v-for='m in memories', :key='m.id')
        span {{ m.fact }}
        BaseButton(variant='ghost', size='sm', @click='onDeleteMemory(m.id)')
          q-icon(name='close', size='14px')

    //- Индикатор остатка дневного лимита (если модель платная и задан лимит)
    .ai-chat__quota-bar(v-if='quotaLabel')
      q-icon(name='payments', size='14px')
      span {{ quotaLabel }}

    //- Лента сообщений
    .ai-chat__messages(ref='messagesEl')
      EmptyState(
        v-if='aiStore.messages.length === 0 && !aiStore.sending',
        title='Задайте вопрос @ai',
        description='Я найду данные по кооперативу, пайщикам, проектам или подготовлю действие с вашим подтверждением.'
      )
        template(#icon)
          q-icon(name='auto_awesome', size='32px', color='primary')

      .ai-msg(
        v-for='msg in aiStore.messages',
        :key='msg.id',
        :class='msg.role === "user" ? "ai-msg--user" : "ai-msg--assistant"'
      )
        .ai-msg__bubble
          .ai-msg__tools(v-if='msg.toolCalls && msg.toolCalls.length > 0')
            details.ai-tools-details
              summary
                q-icon(name='manage_search', size='14px')
                span Шаги поиска ({{ msg.toolCalls.length }})
              ul.ai-tools-list
                li(v-for='(step, idx) in msg.toolCalls', :key='idx') {{ step.status }}

          .ai-msg__content(v-html='renderMarkdown(msg.content)')

          //- Карточка подтверждения мутации (Human-in-the-Loop)
          BaseCard.ai-action-card(v-if='msg.pendingAction')
            .ai-action-card__head
              span.text-weight-medium Предлагаемое действие
              BaseBadge(:variant='actionStatusVariant(msg.pendingAction.status)')
                | {{ actionStatusLabel(msg.pendingAction.status) }}
            .ai-action-card__summary {{ msg.pendingAction.summary }}
            .ai-action-card__error(v-if='msg.pendingAction.error') {{ msg.pendingAction.error }}
            .ai-action-card__buttons(v-if='msg.pendingAction.status === "pending"')
              BaseButton(
                variant='primary',
                size='sm',
                @click='aiStore.confirmAction(msg.id, msg.pendingAction.actionId, true)'
              ) Подтвердить
              BaseButton(
                variant='ghost',
                size='sm',
                @click='aiStore.confirmAction(msg.id, msg.pendingAction.actionId, false)'
              ) Отмена

          .ai-msg__meta(v-if='msg.role === "assistant" && msg.costRub > 0')
            span {{ msg.costRub.toFixed(4) }} ₽

      //- Живой блок размышлений и стриминга по WebSocket
      .ai-msg.ai-msg--assistant(v-if='aiStore.sending || aiStore.thinking || aiStore.streamingText')
        .ai-msg__bubble
          .ai-thinking(v-if='aiStore.thinking')
            q-spinner(size='14px', color='primary')
            span {{ aiStore.toolSteps.length ? aiStore.toolSteps[aiStore.toolSteps.length - 1] : 'Думает…' }}
          .ai-msg__content(v-if='aiStore.streamingText', v-html='renderMarkdown(aiStore.streamingText)')

      BaseBanner(v-if='aiStore.errorText', variant='neg') {{ aiStore.errorText }}

    //- Поле ввода + голосовой ввод
    .ai-chat__composer
      BaseInput.ai-chat__input(
        v-model='draft',
        type='textarea',
        :rows='2',
        placeholder='Спросите @ai… (Enter — отправить, Shift+Enter — новая строка)',
        :disabled='aiStore.sending',
        @keydown.enter.exact.prevent='onSend'
      )
      .ai-chat__composer-actions
        BaseButton(
          v-if='aiStore.access?.voiceEnabled',
          :variant='recording ? "danger" : "secondary"',
          size='sm',
          :disabled='aiStore.sending || transcribing',
          :title='recording ? "Остановить запись" : "Записать голосовое сообщение"',
          @click='onToggleVoice'
        )
          q-icon(:name='recording ? "stop" : "mic"', size='16px')
          span.q-ml-xs(v-if='recording') {{ recordSeconds }}с
        BaseButton(
          variant='primary',
          size='sm',
          :disabled='!draft.trim() || aiStore.sending',
          @click='onSend'
        )
          q-icon(name='send', size='16px')
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  BaseInput,
  BaseSelect,
  DetailsDrawer,
  EmptyState,
} from '@coopenomics/ui-kit';
import { aiAssistantApi } from '../api/aiAssistantApi';
import { useAiAssistantStore } from '../model/useAiAssistantStore';

const route = useRoute();
const aiStore = useAiAssistantStore();

const draft = ref('');
const messagesEl = ref<HTMLElement | null>(null);
const showMemories = ref(false);
const memories = ref<Array<{ id: string; fact: string; updatedAt: string }>>([]);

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

const recording = ref(false);
const transcribing = ref(false);
const recordSeconds = ref(0);
let mediaRecorder: MediaRecorder | null = null;
let recordChunks: Blob[] = [];
let recordTimer: ReturnType<typeof setInterval> | null = null;
let recordStartedAt = 0;

const sessionOptions = computed(() =>
  aiStore.sessions.map((s) => ({
    label: s.title,
    value: s.id,
  }))
);

const quotaLabel = computed(() => {
  const a = aiStore.access;
  if (!a || a.isFreeModel) return '';
  if (a.dailyLimitRub && a.dailyLimitRub > 0) {
    return `Дневной лимит: ${(a.dailySpentRub ?? 0).toFixed(2)} / ${a.dailyLimitRub} ₽`;
  }
  return '';
});

function scrollToBottom() {
  void nextTick(() => {
    if (messagesEl.value) {
      messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
    }
  });
}

watch(
  () => [aiStore.messages.length, aiStore.streamingText, aiStore.toolSteps.length],
  () => scrollToBottom()
);

function onSelectSession(id: string) {
  if (id) void aiStore.selectSession(id);
}

async function onDeleteSession() {
  if (!aiStore.activeSessionId) return;
  await aiStore.deleteSession(aiStore.activeSessionId);
}

async function onSend() {
  const text = draft.value.trim();
  if (!text || aiStore.sending) return;
  draft.value = '';
  const pageContext = `${route.path}${route.meta?.title ? ` (${String(route.meta.title)})` : ''}`;
  await aiStore.sendMessage(text, pageContext);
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

/**
 * Безопасный рендер базового Markdown (экранирование HTML + ссылки + жирный + списки + код).
 */
function renderMarkdown(raw: string): string {
  const escaped = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g, '<a href="$2" target="_self">$1</a>')
    .replace(/\n/g, '<br>');
}

async function onToggleVoice() {
  if (recording.value) {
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
      if (recordSeconds.value >= maxSec) {
        mediaRecorder?.stop();
      }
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
        }
      } catch (err: unknown) {
        aiStore.errorText = err instanceof Error ? err.message : String(err);
      } finally {
        transcribing.value = false;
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
.ai-chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--p-canvas);
}

.ai-chat__toolbar {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  padding: var(--p-3);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface);
}
.ai-chat__session-select {
  flex: 1;
  min-width: 0;
}
.ai-chat__toolbar-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}

.ai-chat__quota-bar {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  padding: var(--p-2) var(--p-3);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}

.ai-chat__memories {
  padding: var(--p-2) var(--p-3);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface-2);
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}
.ai-memory-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink);
}

.ai-chat__messages {
  flex: 1;
  overflow-y: auto;
  padding: var(--p-4);
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.ai-msg {
  display: flex;
  flex-direction: column;
  max-width: 90%;
}
.ai-msg--user {
  align-self: flex-end;
}
.ai-msg--assistant {
  align-self: flex-start;
  width: 100%;
  max-width: 100%;
}

.ai-msg__bubble {
  padding: var(--p-3);
  border-radius: var(--p-r-md);
  border: 1px solid var(--p-line);
  background: var(--p-surface);
  color: var(--p-ink);
  font-size: var(--p-fs-body);
  line-height: 1.5;
  word-break: break-word;
}
.ai-msg--user .ai-msg__bubble {
  background: var(--p-primary-soft);
  border-color: var(--p-primary-line);
}

.ai-msg__content :deep(code) {
  font-family: var(--p-mono);
  font-size: 0.9em;
  padding: 1px 4px;
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
}
.ai-msg__content :deep(a) {
  color: var(--p-primary);
  text-decoration: underline;
}

.ai-msg__tools {
  margin-bottom: var(--p-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
.ai-tools-details summary {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  cursor: pointer;
}
.ai-tools-list {
  margin: var(--p-1) 0 0 var(--p-4);
  padding: 0;
}

.ai-thinking {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
  margin-bottom: var(--p-1);
}

.ai-action-card {
  margin-top: var(--p-3);
}
.ai-action-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-2);
}
.ai-action-card__summary {
  font-size: var(--p-fs-body);
  color: var(--p-ink);
  margin-bottom: var(--p-2);
}
.ai-action-card__error {
  font-size: var(--p-fs-meta);
  color: var(--p-neg);
  margin-bottom: var(--p-2);
}
.ai-action-card__buttons {
  display: flex;
  gap: var(--p-2);
}

.ai-msg__meta {
  margin-top: var(--p-1);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
  text-align: right;
}

.ai-chat__composer {
  display: flex;
  align-items: flex-end;
  gap: var(--p-2);
  padding: var(--p-3);
  border-top: 1px solid var(--p-line);
  background: var(--p-surface);
}
.ai-chat__input {
  flex: 1;
}
.ai-chat__composer-actions {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}
</style>
