import { defineStore } from 'pinia';
import { LocalStorage } from 'quasar';
import { computed, ref, watch } from 'vue';

const namespace = 'commandPalette';

/** Ключ LocalStorage: пайщик открывал окно смены стола. */
const HINT_SEEN_KEY = 'desk:palette-hint-seen';

function readHintSeen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return LocalStorage.getItem(HINT_SEEN_KEY) === true;
  } catch {
    return false;
  }
}

function saveHintSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    LocalStorage.set(HINT_SEEN_KEY, true);
  } catch {
    // localStorage недоступен в приватном режиме
  }
}

export const useCommandPaletteStore = defineStore(namespace, () => {
  const isOpen = ref<boolean>(false);
  /**
   * Окно смены стола уже открывали: кружок на кнопке «Сменить стол» больше не
   * горит (слово владельца 09.12.2026). Без подсказки новый пайщик не знает,
   * что по шапке меню открывается выбор других столов.
   *
   * Приватный ref + computed наружу: Pinia не сериализует computed в
   * __INITIAL_STATE__ при SSR и не перезаписывает значение из localStorage
   * обратно в false при гидрации в браузере.
   */
  const _hintSeen = ref<boolean>(readHintSeen());
  const hintSeen = computed(() => _hintSeen.value);

  watch(isOpen, (open) => {
    if (!open || _hintSeen.value) return;
    _hintSeen.value = true;
    saveHintSeen();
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
