export interface DocumentPackItem {
  /** Уникальный ключ документа в пакете */
  key: string;
  /** Название документа (без ведущей нумерации) */
  title: string;
  /** HTML-содержимое, если используется встроенный вывод без слота #document */
  html?: string;
}

export interface DocumentPackSignerProps {
  /** Список документов в пакете для ознакомления и подписания */
  documents: DocumentPackItem[];
  /** Надзаголовок над основным заголовком (например, «Регистрация») */
  eyebrow?: string;
  /** Заголовок экрана подписания */
  title?: string;
  /** Пояснение под заголовком */
  subtitle?: string;
  /** Подпись над списком документов */
  listCaption?: string;
  /** Текст кнопки подписания */
  submitLabel?: string;
  /** Имя иконки Material для кнопки подписания */
  submitIcon?: string;
  /** Пояснение над кнопкой подписания */
  footerNote?: string;
  /** Состояние загрузки/подготовки пакета — растягивается на всю страницу */
  loading?: boolean;
  /** Текст под спиннером во время загрузки */
  loadingText?: string;
  /** Состояние отправки/подписания */
  submitting?: boolean;
  /** Блокировка кнопки подписания */
  disabled?: boolean;
}
