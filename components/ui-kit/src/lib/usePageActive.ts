import { onActivated, onDeactivated, ref, type Ref } from 'vue';

/**
 * Страница на экране или сохранена за кадром.
 *
 * Страницы-списки стол хранит между переходами (`KeepAlive`, 09.12.2026):
 * пайщик открывает запись и возвращается к тому же месту списка. Телепорт
 * сохранённой страницы Vue за кадр не уносит — поднятая полоса вкладок и
 * кнопки шапки оставались бы поверх следующей страницы. Компонент с
 * телепортом рисует его только при `active`.
 *
 * Вне `KeepAlive` хуки не срабатывают, и значение всегда `true`.
 */
export function usePageActive(): Ref<boolean> {
  const active = ref(true);
  onActivated(() => {
    active.value = true;
  });
  onDeactivated(() => {
    active.value = false;
  });
  return active;
}
