# @coopenomics/ui-kit

Набор интерфейса «Цифрового Кооператива»: один канон вёрстки для стола пайщика
и для приложений каталога (задача 487-38).

## Что внутри

- `src/base` — обёртки над Quasar: `BaseButton`, `BaseInput`, `BaseSelect`,
  `BaseCard`, `BaseTable`, `BaseDialog`, `BaseBadge`, `EmptyState` и другие.
- `src/layout` — шапка страницы `PageHead`, вкладки `PageTabs`.
- `src/lib` — `useFirstLoad` (каркас при первой загрузке), `useTabsScroll`,
  инициалы аватара.
- `src/css` — токены `--p-*`, классы компонентов и правка Quasar под канон.

Оболочки стола (меню, шапка приложения, экран входа, переключатель темы) в
наборе нет: приложение в изолированной рамке её не рисует, тему ему передаёт стол
командой моста `init`.

## Подключение

```ts
import { BaseButton, BaseCard, PageTabs } from '@coopenomics/ui-kit';
```

Стили — один раз на приложение, в этом порядке:

```
@coopenomics/ui-kit/css/tokens.css
@coopenomics/ui-kit/css/components.css
@coopenomics/ui-kit/css/quasar-canon.css
```

Пакет поставляется исходниками (`.vue` с шаблонами pug, TypeScript): его
собирает сборщик приложения — Vite с `@vitejs/plugin-vue`, Quasar и `pug`.
Тексты набора — в общих словарях `@coopenomics/i18n` (раздел `uiKit`);
приложение со своим `vue-i18n` подставляет переводчик через
`setLibraryTranslator`.

Живой эталон компонентов — страница стола `/_dev/ui`.
