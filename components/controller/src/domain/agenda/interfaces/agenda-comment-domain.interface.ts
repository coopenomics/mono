export interface AgendaCommentDomainInterface {
  id: string;
  coopname: string;
  decision_id: number;
  author_username: string;
  body: string;
  mentions: string[];
  created_at: Date;
  edited_at: Date | null;
  deleted_at: Date | null;
  notified_at: Date | null;
}

export interface AgendaCommentCreateData {
  coopname: string;
  decision_id: number;
  author_username: string;
  body: string;
  mentions: string[];
}

export interface AgendaCommentCounts {
  decision_id: number;
  comments_count: number;
  unread_comments_count: number;
}

export interface AgendaCommentReadRecord {
  coopname: string;
  decision_id: number;
  username: string;
  last_read_at: Date;
}
