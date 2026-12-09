import { defineStore } from 'pinia';
import { LocalStorage } from 'quasar';
import { ref, watch } from 'vue';

const namespace = 'commandPalette';

/** Ключ LocalStorage: пайщик открывал окно смены стола. */
const HINT_SEEN_KEY = 'desk:palette-hint-seen';

export const useCommandPaletteStore = defineStore(namespace, () => {
  const isOpen = ref<boolean>(false);
  /**
   * Окно смены стола уже открывали: кружок на кнопке «Сменить стол» больше не
   * горит (слово владельца 09.12.2026). Без подсказки новый пайщик не знает,
   * что по шапке меню открывается выбор других столов.
   */
  const hintSeen = ref<boolean>(LocalStorage.getItem(HINT_SEEN_KEY) === true);

  watch(isOpen, (open) => {
    if (!open || hintSeen.value) return;
    hintSeen.value = true;
    LocalStorage.set(HINT_SEEN_KEY, true);
  });

  function open(): void {
    isOpen.value = true;
  }
  function close(): void {
    isOpen.value = false;
  }
  function toggle(): void {
    isOpen.value = !isOpen.value;
  }

  return { isOpen, hintSeen, open, close, toggle };
});
