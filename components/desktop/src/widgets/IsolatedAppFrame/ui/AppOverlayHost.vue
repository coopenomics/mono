<template lang="pug">
//- Окно приложения каталога поверх стола (487-46): рамка страницы приложения
//- на весь экран. Окно не закрывается пайщиком — его закрывает приложение
//- командой моста `close`, когда дело сделано (подпись на месте у стойки).
//- Класс app-overlay снимает с диалога рамку, скругление и поля: рамка
//- приложения занимает экран от края до края.
BaseDialog.app-overlay(
  :model-value='open',
  maximized,
  canvas,
  hide-close-button,
  :close-on-backdrop='false',
  :close-on-escape='false',
  :close-on-route-change='false'
)
  IsolatedAppFrame(v-if='open', v-bind='frame', :fixed-page='fixedPage', @close='open = false')
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BaseDialog } from '@coopenomics/ui-kit';
import { useSessionStore } from 'src/entities/Session';
import { useLiveReload } from 'src/shared/lib/realtime';
import { appField } from '../model/app-session';
import { liveTableRef } from '../model/bridge';
import type { FrameOverlay } from '../model/descriptor';
import type { FrameView } from '../model/frame-view';
import IsolatedAppFrame from './IsolatedAppFrame.vue';

/**
 * Стол спрашивает запрос-проверку приложения при входе пайщика и по сигналу
 * таблиц ленты, объявленных окном. Ответ `true` открывает окно; открытое окно
 * стол не закрывает сам — рамка закрывает его командой `close`. Рамка
 * загружается только на время, пока окно открыто.
 */
const props = defineProps<{ frame: FrameView; overlay: FrameOverlay }>();

const session = useSessionStore();
const open = ref(false);
const fixedPage = computed(() => ({ page: props.overlay.page, params: {} }));

async function check(): Promise<void> {
  if (!session.isAuth) {
    open.value = false;
    return;
  }
  if (open.value) return;
  try {
    open.value = (await appField<boolean>(props.frame.packageId, props.overlay.check.query)) === true;
  } catch {
    // Приложение не ответило или отказало — окна нет; следующий сигнал ленты спросит снова.
  }
}

watch(() => session.isAuth, () => void check(), { immediate: true });
useLiveReload(props.overlay.check.tables.map((table) => liveTableRef(table, props.frame.packageId)), check);
</script>

<style>
/*
 * Окно приложения поверх стола — весь экран, без оформления диалога (487-46,
 * 04.12.2026). Без этих правил рамка стояла в карточке диалога: тонкая линия
 * вокруг, поле 16 px и пустая полоса снизу — высота рамки была рассчитана как
 * страница стола под шапкой. Стиль общий, не scoped: диалог выводится в body,
 * класс app-overlay стоит на корне q-dialog.
 */
.app-overlay .base-dialog {
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.app-overlay .base-dialog__body {
  padding: 0;
}

.app-overlay .isolated-frame {
  flex: 1 1 auto;
  min-height: 0;
}

.app-overlay .isolated-frame__view {
  min-height: 0;
}
</style>
