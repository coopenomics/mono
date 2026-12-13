export interface DetailsDrawerProps {
  /** Управляющий v-model — drawer открыт/закрыт */
  modelValue: boolean;
  /** Заголовок в шапке */
  title?: string;
  /** Ширина side-sheet (px). На xs игнорируется — fullscreen. */
  width?: number;
  /** Показывать кнопку «×» */
  closable?: boolean;
  /** Закрывать при клике вне (по backdrop). По умолчанию `true`. */
  clickOutsideClose?: boolean;
  /**
   * Тело без внутренних отступов: содержимое само держит поля и встаёт
   * вплотную к краям панели (редактор, холст диаграммы). По умолчанию `false`.
   */
  flush?: boolean;
  /** Разрешить изменение ширины перетаскиванием левого края (только десктоп) */
  resizable?: boolean;
  /** Минимальная ширина при ресайзе (px). По умолчанию 360. */
  minWidth?: number;
  /** Максимальная ширина при ресайзе (px). По умолчанию 1100. */
  maxWidth?: number;
  /** Ключ localStorage для запоминания выбранной ширины */
  storageKey?: string;
}
