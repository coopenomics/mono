import { onBeforeUnmount, ref } from 'vue';

/** Локальный посекундный таймер обратного отсчёта для кнопки повторной отправки письма (не опрос сервера). */
export function useResendCountdown() {
  const seconds = ref(0);
  let timer: ReturnType<typeof setInterval> | null = null;

  function stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function start(initialSeconds: number): void {
    stop();
    seconds.value = Math.max(0, initialSeconds);
    if (seconds.value <= 0) return;
    // timing: ui — локальный обратный отсчёт 60 с для кнопки повторной отправки кода
    timer = setInterval(() => {
      if (seconds.value <= 1) {
        seconds.value = 0;
        stop();
      } else {
        seconds.value -= 1;
      }
    }, 1000);
  }

  onBeforeUnmount(stop);

  return { seconds, start, stop };
}
