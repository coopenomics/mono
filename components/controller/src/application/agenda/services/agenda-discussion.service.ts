import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  PaginationInputDomainInterface,
  PaginationResultDomainInterface,
} from '~/domain/common/interfaces/pagination.interface';
import { ACCOUNT_DATA_PORT, type AccountDataPort } from '~/domain/account/ports/account-data.port';
import { SOVIET_BLOCKCHAIN_PORT, type SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import {
  AGENDA_COMMENT_REPOSITORY,
  type AgendaCommentRepository,
} from '~/domain/agenda/repositories/agenda-comment.repository';
import { extractMentionsFromBody } from '~/domain/agenda/utils/extract-mentions.util';
import type { AgendaCommentDomainInterface } from '~/domain/agenda/interfaces/agenda-comment-domain.interface';
import { ChainChangesService } from '~/infrastructure/blockchain/chain-changes.service';
import config from '~/config/config';
import { t } from '~/i18n';
import { AgendaCommentDTO } from '../dto/agenda-comment.dto';
import { AGENDA_COMMENT_MAX_LENGTH } from '../dto/agenda-comment-input.dto';
import { CouncilMemberDTO, CouncilMemberRole } from '../dto/council-member.dto';

interface CouncilDirectoryEntry {
  username: string;
  role: CouncilMemberRole;
}

@Injectable()
export class AgendaDiscussionService {
  constructor(
    @Inject(AGENDA_COMMENT_REPOSITORY)
    private readonly commentRepository: AgendaCommentRepository,
    @Inject(SOVIET_BLOCKCHAIN_PORT)
    private readonly sovietBlockchainPort: SovietBlockchainPort,
    @Inject(ACCOUNT_DATA_PORT)
    private readonly accountPort: AccountDataPort,
    @Optional()
    @Inject(ChainChangesService)
    private readonly chainChanges: ChainChangesService | null = null
  ) {}

  private normalizeCommentId(rawId: string): string {
    const trimmed = String(rawId ?? '').trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new NotFoundException(t('agenda.discussion.commentNotFound'));
    }
    return trimmed;
  }

  private normalizeBody(raw: string): string {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException(t('agenda.discussion.emptyBody'));
    }
    if (trimmed.length > AGENDA_COMMENT_MAX_LENGTH) {
      throw new BadRequestException(t('agenda.discussion.maxLengthExceeded', { maxLength: AGENDA_COMMENT_MAX_LENGTH }));
    }
    return trimmed;
  }

  private async loadCouncilDirectory(): Promise<CouncilDirectoryEntry[]> {
    const boards = await this.sovietBlockchainPort.getBoards(config.coopname);
    const sovietBoard = boards.find((b) => b.type === 'soviet');
    if (!sovietBoard) return [];

    return sovietBoard.members.map((m) => ({
      username: String(m.username),
      role: String(m.position) === 'chairman' ? CouncilMemberRole.CHAIRMAN : CouncilMemberRole.MEMBER,
    }));
  }

  private async resolveDisplayNames(usernames: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(usernames.filter(Boolean))];
    const map = new Map<string, string>();
    await Promise.all(
      unique.map(async (username) => {
        try {
          const name = await this.accountPort.getDisplayName(username);
          map.set(username, name || username);
        } catch {
          map.set(username, username);
        }
      })
    );
    return map;
  }

  private async enrichComments(comments: AgendaCommentDomainInterface[]): Promise<AgendaCommentDTO[]> {
    if (comments.length === 0) return [];
    const [directory, namesMap] = await Promise.all([
      this.loadCouncilDirectory(),
      this.resolveDisplayNames(comments.map((c) => c.author_username)),
    ]);

    const roleByUsername = new Map<string, CouncilMemberRole>(directory.map((d) => [d.username, d.role]));

    return comments.map(
      (comment) =>
        new AgendaCommentDTO({
          id: comment.id,
          decision_id: comment.decision_id,
          author_username: comment.author_username,
          author_name: namesMap.get(comment.author_username) ?? comment.author_username,
          author_role: roleByUsername.get(comment.author_username) ?? CouncilMemberRole.MEMBER,
          body: comment.body,
          mentions: comment.mentions,
          created_at: comment.created_at,
          edited_at: comment.edited_at,
        })
    );
  }

  public async getCouncilMembers(): Promise<CouncilMemberDTO[]> {
    const directory = await this.loadCouncilDirectory();
    if (directory.length === 0) return [];

    const namesMap = await this.resolveDisplayNames(directory.map((d) => d.username));
    return directory
      .map(
        (entry) =>
          new CouncilMemberDTO({
            username: entry.username,
            display_name: namesMap.get(entry.username) ?? entry.username,
            role: entry.role,
          })
      )
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === CouncilMemberRole.CHAIRMAN ? -1 : 1;
        return a.display_name.localeCompare(b.display_name, 'ru');
      });
  }

  public async getComments(
    decisionId: number,
    options?: PaginationInputDomainInterface
  ): Promise<PaginationResultDomainInterface<AgendaCommentDTO>> {
    if (!Number.isInteger(decisionId) || decisionId <= 0) {
      throw new BadRequestException(t('agenda.discussion.invalidDecisionId'));
    }

    const page = await this.commentRepository.findByDecisionPaginated(
      config.coopname,
      decisionId,
      options ?? { page: 1, limit: 50, sortOrder: 'ASC' }
    );
    const items = await this.enrichComments(page.items);
    return {
      ...page,
      items,
    };
  }

  public async createComment(
    authorUsername: string,
    decisionId: number,
    rawBody: string,
    explicitMentions?: string[]
  ): Promise<AgendaCommentDTO> {
    const body = this.normalizeBody(rawBody);
    const [decision, directory] = await Promise.all([
      this.sovietBlockchainPort.getDecision(config.coopname, String(decisionId)),
      this.loadCouncilDirectory(),
    ]);

    if (!decision) {
      throw new BadRequestException(t('agenda.discussion.questionClosed'));
    }

    const councilSet = new Set(directory.map((d) => d.username.toLowerCase()));
    const mentions = extractMentionsFromBody(body, explicitMentions, councilSet, authorUsername);

    const created = await this.commentRepository.create({
      coopname: config.coopname,
      decision_id: decisionId,
      author_username: authorUsername,
      body,
      mentions,
    });

    await this.commentRepository.markRead(config.coopname, decisionId, authorUsername, created.created_at);
    await this.chainChanges?.publishLocal('agenda_comments', String(decisionId));

    const [enriched] = await this.enrichComments([created]);
    return enriched;
  }

  public async updateComment(
    authorUsername: string,
    commentId: string,
    rawBody: string,
    explicitMentions?: string[]
  ): Promise<AgendaCommentDTO> {
    const normalizedId = this.normalizeCommentId(commentId);
    const body = this.normalizeBody(rawBody);
    const existing = await this.commentRepository.findById(config.coopname, normalizedId);
    if (!existing) {
      throw new NotFoundException(t('agenda.discussion.commentNotFound'));
    }
    if (existing.author_username !== authorUsername) {
      throw new ForbiddenException(t('agenda.discussion.editForbidden'));
    }

    const directory = await this.loadCouncilDirectory();
    const councilSet = new Set(directory.map((d) => d.username.toLowerCase()));
    const mentions = extractMentionsFromBody(body, explicitMentions, councilSet, authorUsername);

    const updated = await this.commentRepository.updateBody(config.coopname, normalizedId, body, mentions);
    if (!updated) {
      throw new NotFoundException(t('agenda.discussion.commentNotFound'));
    }

    await this.chainChanges?.publishLocal('agenda_comments', String(updated.decision_id));

    const [enriched] = await this.enrichComments([updated]);
    return enriched;
  }

  public async deleteComment(authorUsername: string, commentId: string): Promise<boolean> {
    const normalizedId = this.normalizeCommentId(commentId);
    const existing = await this.commentRepository.findById(config.coopname, normalizedId);
    if (!existing) {
      throw new NotFoundException(t('agenda.discussion.commentNotFound'));
    }
    if (existing.author_username !== authorUsername) {
      throw new ForbiddenException(t('agenda.discussion.deleteForbidden'));
    }

    const deleted = await this.commentRepository.softDelete(config.coopname, normalizedId);
    if (deleted) {
      await this.chainChanges?.publishLocal('agenda_comments', String(existing.decision_id));
    }
    return deleted;
  }

  public async markRead(username: string, decisionId: number): Promise<boolean> {
    if (!Number.isInteger(decisionId) || decisionId <= 0) {
      throw new BadRequestException(t('agenda.discussion.invalidDecisionId'));
    }
    await this.commentRepository.markRead(config.coopname, decisionId, username);
    await this.chainChanges?.publishLocal('agenda_comment_reads', String(decisionId), { username });
    return true;
  }
}
