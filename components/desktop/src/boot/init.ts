import { boot } from 'quasar/wrappers';
import { setActivePinia, type Pinia } from 'pinia';
import { useInitAppProcess } from 'src/processes/init-app';

/**
 * На сервере глобальная `activePinia` общая на процесс Node: при двух и более
 * одновременных SSR-запросах второй запрос переключает её на себя, пока первый
 * ждёт `await`. Передаём экземпляр Pinia конкретного запроса явно по всей
 * цепочке инициализации — сторы запроса больше не зависят от `activePinia` и не
 * могут записаться в состояние соседнего запроса.
 */
export default boot(async ({ router, store, ssrContext }) => {
  const pinia = (store as Pinia | undefined) ?? undefined;
  if (typeof window === 'undefined' && pinia) {
    setActivePinia(pinia);
  }
  await useInitAppProcess(router, ssrContext, pinia);
});
