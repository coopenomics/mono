import { defineComponent, h, type Component } from 'vue';
import { Editor as KitEditor } from '@coopenomics/ui-kit/editor';
import { sanitizeEditorMarkdown } from 'src/shared/lib/utils/sanitizeEditorMarkdown';

/**
 * Редактор стола — редактор ui-kit с очисткой Markdown из cooptypes, общей с
 * сервером (487-39: сам редактор переехал в ui-kit для приложений в рамке).
 * Свойства, события и слоты передаются как есть.
 */
// Свойства стол передаёт как есть (attrs), поэтому перегрузку h() по
// свойствам редактора TypeScript не подбирает: компонент приводится к общему типу.
const KitEditorComponent = KitEditor as unknown as Component;

export const Editor = defineComponent({
  name: 'DeskEditor',
  inheritAttrs: false,
  setup(_props, { attrs, slots }) {
    return () => h(KitEditorComponent, { ...attrs, sanitize: sanitizeEditorMarkdown }, slots);
  },
});
