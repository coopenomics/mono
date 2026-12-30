import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Workflows } from '@coopenomics/notifications';
import { NOTIFICATION_PORT, type INotificationPort } from '@coopenomics/innercoop';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { ACCOUNT_DATA_PORT, type AccountDataPort } from '~/domain/account/ports/account-data.port';
import {
  AGENDA_COMMENT_REPOSITORY,
  type AgendaCommentRepository,
} from '~/domain/agenda/repositories/agenda-comment.repository';
import type { AgendaCommentDomainInterface } from '~/domain/agenda/interfaces/agenda-comment-domain.interface';
import { replaceMentionUsernamesWithDisplayNames } from '~/domain/agenda/utils/extract-mentions.util';
import { resolveCooperativeDisplayName } from '~/shared/utils/coop-display-name.util';
import config from '~/config/config';
import { t } from '~/i18n';

const PREVIEW_MAX_LENGTH = 200;
const MAX_AUTHORS_IN_SUMMARY = 3;

function truncatePreview(text: string, maxLength = PREVIEW_MAX_LENGTH): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildAuthorsSummary(usernames: string[], namesMap: Map<string, string>): string {
  const unique = [...new Set(usernames.map((u) => u.trim().toLowerCase()))];
  const resolved = unique.map((u) => namesMap.get(u) ?? u);
  if (resolved.length <= MAX_AUTHORS_IN_SUMMARY) {
    return resolved.join(', ');
  }
  const rest = resolved.length - MAX_AUTHORS_IN_SUMMARY;
  return t('agenda.discussion.authorsMore', {
    authors: resolved.slice(0, MAX_AUTHORS_IN_SUMMARY).join(', '),
    count: rest,
  });
}

/**
 * Пакетная отправка уведомлений членам совета о новых сообщениях в обсуждениях
 * вопросов повестки (FF5-4).
 *
 * Запускается по интервалу `config.agenda_discussion.notify_interval_ms` (по умолчанию
 * 10 минут), атомарно захватывает необработанные сообщения из `agenda_comments`,
 * группирует по вопросу и направляет каждому члену совета не более одного сводного
 * уведомления по вопросу, исключая автора и уже прочитавших обсуждение.
 */
@Injectable()
export class AgendaDiscussionDigestService implements OnModuleInit {
  private isRunning = false;

  constructor(
    @Inject(AGENDA_COMMENT_REPOSITORY)
    private readonly commentRepository: AgendaCommentRepository,
    @Inject(NOTIFICATION_PORT)
    private readonly notificationPort: INotificationPort,
    @Inject(ACCOUNT_DATA_PORT)
    private readonly accountPort: AccountDataPort,
    private readonly logger: WinstonLoggerService
  ) {
    this.logger.setContext(AgendaDiscussionDigestService.name);
  }

  onModuleInit(): void {
    this.logger.log(
      `AgendaDiscussionDigestService инициализирован (интервал ${config.agenda_discussion.notify_interval_ms} мс)`
    );
  }

  @Interval('agenda-discussion-digest', config.agenda_discussion.notify_interval_ms)
  async handleDigestInterval(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await this.flushPendingDigests();
    } catch (error: any) {
      this.logger.error(`Ошибка пакетной отправки уведомлений обсуждений повестки: ${error?.message}`, error?.stack);
    } finally {
      this.isRunning = false;
    }
  }

  async flushPendingDigests(): Promise<number> {
    const coopname = config.coopname;
    const claimed = await this.commentRepository.claimUnnotifiedComments(coopname);
    if (claimed.length === 0) return 0;

    const byDecision = this.groupByDecision(claimed);
    const decisionIds = [...byDecision.keys()];
    const ctx = await this.loadDigestContext(coopname, claimed, decisionIds);
    if (ctx.councilMembers.length === 0) return 0;

    let sentCount = 0;
    for (const [decisionId, comments] of byDecision.entries()) {
      sentCount += await this.sendDecisionDigests(coopname, decisionId, comments, ctx);
    }

    if (sentCount > 0) {
      this.logger.log(
        `Отправлено ${sentCount} пакетных уведомлений по обсуждениям повестки (${claimed.length} сообщений в ${decisionIds.length} вопросах)`
      );
    }

    return sentCount;
  }

  private groupByDecision(claimed: AgendaCommentDomainInterface[]): Map<number, AgendaCommentDomainInterface[]> {
    const byDecision = new Map<number, AgendaCommentDomainInterface[]>();
    for (const comment of claimed) {
      const list = byDecision.get(comment.decision_id);
      if (list) list.push(comment);
      else byDecision.set(comment.decision_id, [comment]);
    }
    return byDecision;
  }

  private async loadDigestContext(
    coopname: string,
    claimed: AgendaCommentDomainInterface[],
    decisionIds: number[]
  ) {
    const [chairmen, members, reads, coop] = await Promise.all([
      this.accountPort.getAccounts({ role: 'chairman' }, { page: 1, limit: 10, sortOrder: 'ASC' }),
      this.accountPort.getAccounts({ role: 'member' }, { page: 1, limit: 100, sortOrder: 'ASC' }),
      this.commentRepository.getReadsByDecisionIds(coopname, decisionIds),
      this.accountPort.getAccount(coopname).catch(() => null),
    ]);

    const councilByUsername = new Map<string, (typeof chairmen.items)[number]>();
    for (const item of [...chairmen.items, ...members.items]) {
      councilByUsername.set(item.username, item);
    }

    const readMap = new Map<string, Date>();
    for (const r of reads) {
      readMap.set(`${r.decision_id}:${r.username.trim().toLowerCase()}`, r.last_read_at);
    }

    const displayNames = await this.resolveDisplayNames(claimed);
    const coopShortName = resolveCooperativeDisplayName(coopname, {
      organization: coop?.private_account?.organization_data,
    });

    return {
      councilMembers: [...councilByUsername.values()],
      readMap,
      displayNames,
      coopShortName,
    };
  }

  private async resolveDisplayNames(claimed: AgendaCommentDomainInterface[]): Promise<Map<string, string>> {
    const usernames = [
      ...new Set(
        [...claimed.map((c) => c.author_username), ...claimed.flatMap((c) => c.mentions)]
          .map((u) => u.trim().toLowerCase())
          .filter(Boolean)
      ),
    ];
    const names = new Map<string, string>();
    await Promise.all(
      usernames.map(async (username) => {
        try {
          names.set(username, (await this.accountPort.getDisplayName(username)) || username);
        } catch {
          names.set(username, username);
        }
      })
    );
    return names;
  }

  private async sendDecisionDigests(
    coopname: string,
    decisionId: number,
    comments: AgendaCommentDomainInterface[],
    ctx: Awaited<ReturnType<AgendaDiscussionDigestService['loadDigestContext']>>
  ): Promise<number> {
    const batchKey = `${decisionId}:${comments[0].id}-${comments[comments.length - 1].id}`;
    const discussionUrl = `${config.frontend_url}/${coopname}/soviet/agenda/${decisionId}#discussion`;
    let sentCount = 0;

    for (const member of ctx.councilMembers) {
      const subscriberId = member.provider_account?.subscriber_id?.trim();
      if (!subscriberId) continue;

      const payload = this.buildMemberPayload(coopname, decisionId, comments, member.username, batchKey, discussionUrl, ctx);
      if (!payload) continue;

      try {
        await this.notificationPort.notify({
          coopname,
          workflowId: Workflows.AgendaDiscussionDigest.id,
          to: {
            subscriberId,
            email: member.provider_account?.email ?? undefined,
            username: member.username,
          },
          payload,
        });
        sentCount++;
      } catch (error: any) {
        this.logger.error(
          `Ошибка отправки пакетного уведомления обсуждения вопроса №${decisionId} члену совета ${member.username}: ${error?.message}`
        );
      }
    }

    return sentCount;
  }

  private buildMemberPayload(
    coopname: string,
    decisionId: number,
    comments: AgendaCommentDomainInterface[],
    username: string,
    batchKey: string,
    discussionUrl: string,
    ctx: Awaited<ReturnType<AgendaDiscussionDigestService['loadDigestContext']>>
  ): Workflows.AgendaDiscussionDigest.IPayload | null {
    const normalizedUsername = username.trim().toLowerCase();
    const lastReadAt = ctx.readMap.get(`${decisionId}:${normalizedUsername}`);
    const unreadForMember = comments.filter(
      (c) => c.author_username.trim().toLowerCase() !== normalizedUsername && (!lastReadAt || c.created_at > lastReadAt)
    );
    if (unreadForMember.length === 0) return null;

    const mentionComments = unreadForMember.filter((c) => c.mentions.includes(normalizedUsername));
    const hasMention = mentionComments.length > 0;
    const previewSource = hasMention
      ? mentionComments[mentionComments.length - 1]
      : unreadForMember[unreadForMember.length - 1];
    const readableBody = replaceMentionUsernamesWithDisplayNames(previewSource.body, ctx.displayNames);

    return {
      coopname,
      coopShortName: ctx.coopShortName,
      decision_id: String(decisionId),
      questionTitle: t('agenda.discussion.questionTitle', { decisionId }),
      messagesCount: unreadForMember.length,
      authorsSummary: buildAuthorsSummary(
        unreadForMember.map((c) => c.author_username),
        ctx.displayNames
      ),
      hasMention,
      previewText: truncatePreview(readableBody),
      discussionUrl,
      batchKey,
    };
  }
}
