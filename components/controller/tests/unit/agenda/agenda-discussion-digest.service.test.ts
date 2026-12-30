import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { AgendaDiscussionDigestService } from '~/application/agenda/services/agenda-discussion-digest.service';
import type {
  AgendaCommentDomainInterface,
  AgendaCommentReadRecord,
} from '~/domain/agenda/interfaces/agenda-comment-domain.interface';

function makeComment(overrides: Partial<AgendaCommentDomainInterface>): AgendaCommentDomainInterface {
  return {
    id: '1',
    coopname: config.coopname,
    decision_id: 7,
    author_username: 'member1',
    body: 'Текст сообщения',
    mentions: [],
    created_at: new Date('2026-12-29T10:00:00Z'),
    edited_at: null,
    deleted_at: null,
    notified_at: new Date('2026-12-29T10:10:00Z'),
    ...overrides,
  };
}

function makeFixture(claimed: AgendaCommentDomainInterface[], reads: AgendaCommentReadRecord[] = []) {
  const commentRepo = {
    claimUnnotifiedComments: jest.fn(async () => claimed),
    getReadsByDecisionIds: jest.fn(async () => reads),
  } as any;

  const notificationPort = {
    notify: jest.fn(async () => ({ acknowledged: true, outboxIds: ['1'] })),
  } as any;

  const account = (username: string) => ({
    username,
    provider_account: {
      email: `${username}@example.com`,
      subscriber_id: `sub-${username}`,
    },
  });

  const accountPort = {
    getAccounts: jest.fn(async (filter: { role: string }) => ({
      items:
        filter.role === 'chairman'
          ? [account('chair1')]
          : [account('member1'), account('member2'), account('member3')],
    })),
    getAccount: jest.fn(async () => ({
      private_account: { organization_data: { short_name: 'ПК «Восход»' } },
    })),
    getDisplayName: jest.fn(async (u: string) =>
      u === 'chair1' ? 'Иванов И. И.' : u === 'member1' ? 'Петров П. П.' : 'Сидоров С. С.'
    ),
  } as any;

  const logger = {
    setContext: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as any;

  const service = new AgendaDiscussionDigestService(commentRepo, notificationPort, accountPort, logger);
  return { service, commentRepo, notificationPort };
}

describe('AgendaDiscussionDigestService', () => {
  it('группирует несколько сообщений в одно пакетное уведомление, исключает автора и прочитавших, выделяет упоминание', async () => {
    const comments: AgendaCommentDomainInterface[] = [
      makeComment({
        id: '101',
        decision_id: 42,
        author_username: 'member1',
        body: 'Первый вопрос по документам',
        created_at: new Date('2026-12-29T10:01:00Z'),
      }),
      makeComment({
        id: '102',
        decision_id: 42,
        author_username: 'chair1',
        body: '@member2 уточните, пожалуйста, реквизиты',
        mentions: ['member2'],
        created_at: new Date('2026-12-29T10:03:00Z'),
      }),
    ];

    // member3 уже прочитал обсуждение после последнего сообщения
    const reads: AgendaCommentReadRecord[] = [
      {
        coopname: config.coopname,
        decision_id: 42,
        username: 'member3',
        last_read_at: new Date('2026-12-29T10:05:00Z'),
      },
    ];

    const { service, notificationPort } = makeFixture(comments, reads);
    const sent = await service.flushPendingDigests();

    // chair1 получает уведомление про сообщение member1 (1 шт.),
    // member1 получает уведомление про сообщение chair1 (1 шт.),
    // member2 получает сводное уведомление про оба сообщения (2 шт.) с hasMention=true,
    // member3 не получает ничего (уже прочитал).
    expect(sent).toBe(3);
    expect(notificationPort.notify).toHaveBeenCalledTimes(3);

    const byRecipient = new Map<string, any>(
      notificationPort.notify.mock.calls.map((c: any[]) => [c[0].to.username, c[0]])
    );

    expect(byRecipient.has('member3')).toBe(false);

    const forMember2 = byRecipient.get('member2');
    expect(forMember2.workflowId).toBe(Workflows.AgendaDiscussionDigest.id);
    expect(forMember2.payload).toMatchObject({
      decision_id: '42',
      messagesCount: 2,
      hasMention: true,
      previewText: '@Сидоров С. С. уточните, пожалуйста, реквизиты',
      discussionUrl: `${config.frontend_url}/${config.coopname}/soviet/agenda/42#discussion`,
    });

    const forChair = byRecipient.get('chair1');
    expect(forChair.payload.messagesCount).toBe(1);
    expect(forChair.payload.hasMention).toBe(false);
  });

  it('не отправляет ничего при пустой очереди необработанных сообщений', async () => {
    const { service, notificationPort } = makeFixture([]);
    const sent = await service.flushPendingDigests();
    expect(sent).toBe(0);
    expect(notificationPort.notify).not.toHaveBeenCalled();
  });
});
