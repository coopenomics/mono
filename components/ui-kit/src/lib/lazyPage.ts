/**
 * Ленивая страница приложения (487-42): код страницы грузится по требованию,
 * а загрузку видно полосой вдоль верхнего края и курсором «идёт загрузка»
 * (`pageLoading`). Приложения каталога объявляют страницы через неё —
 * индикатор загрузки один для стола и всех приложений.
 */
import { defineAsyncComponent, type Component } from 'vue';
import { trackPageLoading } from './pageLoading';

export function lazyPage(loader: () => Promise<Component | { default: Component }>): Component {
  return defineAsyncComponent(() => trackPageLoading(loader()));
}
