import type {
  PaginationInputDomainInterface,
  PaginationResultDomainInterface,
} from '~/domain/common/interfaces/pagination.interface';
import type {
  AgendaCommentCounts,
  AgendaCommentCreateData,
  AgendaCommentDomainInterface,
  AgendaCommentReadRecord,
} from '../interfaces/agenda-comment-domain.interface';

export const AGENDA_COMMENT_REPOSITORY = Symbol('AgendaCommentRepository');

export interface AgendaCommentRepository {
  create(data: AgendaCommentCreateData): Promise<AgendaCommentDomainInterface>;
  findById(coopname: string, id: string): Promise<AgendaCommentDomainInterface | null>;
  findByDecisionPaginated(
    coopname: string,
    decisionId: number,
    options?: PaginationInputDomainInterface
  ): Promise<PaginationResultDomainInterface<AgendaCommentDomainInterface>>;
  updateBody(
    coopname: string,
    id: string,
    body: string,
    mentions: string[]
  ): Promise<AgendaCommentDomainInterface | null>;
  softDelete(coopname: string, id: string): Promise<boolean>;
  markRead(coopname: string, decisionId: number, username: string, readAt?: Date): Promise<void>;
  getCountsByDecisionIds(
    coopname: string,
    decisionIds: number[],
    viewerUsername: string
  ): Promise<Map<number, AgendaCommentCounts>>;
  claimUnnotifiedComments(coopname: string): Promise<AgendaCommentDomainInterface[]>;
  getReadsByDecisionIds(coopname: string, decisionIds: number[]): Promise<AgendaCommentReadRecord[]>;
}
