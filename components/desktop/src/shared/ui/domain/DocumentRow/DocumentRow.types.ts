import type { BaseBadgeVariant } from '@coopenomics/ui-kit';

export type DocumentType = 'docx' | 'pdf' | 'html' | 'txt' | 'image' | 'protocol' | 'package' | 'document';
export type DocumentStatus = 'draft' | 'signed' | 'rejected' | 'pending';

export interface DocumentRowBadge {
  label: string;
  variant?: BaseBadgeVariant;
}

export interface DocumentRowDoc {
  id?: string;
  type: DocumentType;
  title: string;
  status?: DocumentStatus;
  date?: string;
  author?: string;
  subtitle?: string;
  description?: string;
  badge?: DocumentRowBadge;
}

export interface DocumentRowProps {
  document: DocumentRowDoc;
  clickable?: boolean;
  /** Плоский режим внутри общего списка: без собственной внешней рамки и тени. */
  flush?: boolean;
}
