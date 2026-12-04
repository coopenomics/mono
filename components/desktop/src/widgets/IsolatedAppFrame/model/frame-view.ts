import type { FramePage } from './descriptor';

/**
 * Свойства рамки приложения, общие для страницы стола, вкладки участка и
 * окна поверх стола (487-46): что рисовать и что рамке позволено.
 */
export interface FrameView {
  packageId: string;
  title: string;
  html: string;
  src: string | null;
  workspace: string;
  pages: FramePage[];
  coreOperations: string[];
  chainTables: string[];
}
