import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AgendaDiscussionService } from '~/application/agenda/services/agenda-discussion.service';
import { CouncilMemberRole } from '~/application/agenda/dto/council-member.dto';
import type { AgendaCommentDomainInterface } from '~/domain/agenda/interfaces/agenda-comment-domain.interface';

function makeComment(overrides: Partial<AgendaCommentDomainInterface> = {}): AgendaCommentDomainInterface {
  return {
    id: '10',
    coopname: 'voskhod',
    decision_id: 42,
    author_username: 'member1',
    body: 'Текст комментария',
    mentions: [],
    created_at: new Date('2026-12-29T10:00:00Z'),
    edited_at: null,
    deleted_at: null,
    notified_at: null,
    ...overrides,
  };
}

function makeFixture(options: { decisionExists?: boolean; existingComment?: AgendaCommentDomainInterface | null } = {}) {
  const commentRepo = {
    create: jest.fn(async (data) =>
      makeComment({
        id: '11',
        decision_id: data.decision_id,
        author_username: data.author_username,
        body: data.body,
        mentions: data.mentions,
      })
    ),
    findById: jest.fn(async () => (options.existingComment === undefined ? makeComment() : options.existingComment)),
    findByDecisionPaginated: jest.fn(async () => ({
      items: [makeComment()],
      totalCount: 1,
      totalPages: 1,
      currentPage: 1,
    })),
    updateBody: jest.fn(async (_coop, id, body, mentions) =>
      makeComment({ id, body, mentions, edited_at: new Date('2026-12-29T10:05:00Z') })
    ),
    softDelete: jest.fn(async () => true),
    markRead: jest.fn(async () => undefined),
    getCountsByDecisionIds: jest.fn(async () => new Map()),
    claimUnnotifiedComments: jest.fn(async () => []),
    getReadsByDecisionIds: jest.fn(async () => []),
  } as any;

  const sovietPort = {
    getDecision: jest.fn(async () => (options.decisionExists === false ? null : { id: 42 })),
    getBoards: jest.fn(async () => [
      {
        type: 'soviet',
        members: [
          { username: 'chair1', position: 'chairman' },
          { username: 'member1', position: 'member' },
          { username: 'member2', position: 'member' },
        ],
      },
    ]),
  } as any;

  const accountPort = {
    getDisplayName: jest.fn(async (username: string) =>
      username === 'chair1' ? 'Иванов И. И.' : username === 'member1' ? 'Петров П. П.' : 'Сидоров С. С.'
    ),
  } as any;

  const chainChanges = {
    publishLocal: jest.fn(async () => undefined),
  } as any;

  const service = new AgendaDiscussionService(commentRepo, sovietPort, accountPort, chainChanges);
  return { service, commentRepo, sovietPort, accountPort, chainChanges };
}

describe('AgendaDiscussionService', () => {
  it('создаёт сообщение, нормализует упоминания, отмечает прочтение автору и публикует live-сигнал', async () => {
    const { service, commentRepo, chainChanges } = makeFixture();
    const dto = await service.createComment('member1', 42, '  @chair1 уточните сумму  ', ['member2', 'outsider']);

    expect(commentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        decision_id: 42,
        author_username: 'member1',
        body: '@chair1 уточните сумму',
        mentions: ['member2', 'chair1'],
      })
    );
    expect(commentRepo.markRead).toHaveBeenCalledWith(expect.any(String), 42, 'member1', expect.any(Date));
    expect(chainChanges.publishLocal).toHaveBeenCalledWith('agenda_comments', '42');
    expect(dto.author_name).toBe('Петров П. П.');
    expect(dto.author_role).toBe(CouncilMemberRole.MEMBER);
  });

  it('отклоняет создание сообщения для вопроса, снятого с повестки', async () => {
    const { service, commentRepo } = makeFixture({ decisionExists: false });
    await expect(service.createComment('member1', 999, 'Комментарий')).rejects.toThrow(BadRequestException);
    expect(commentRepo.create).not.toHaveBeenCalled();
  });

  it('запрещает редактирование и удаление чужого сообщения', async () => {
    const { service, commentRepo } = makeFixture({
      existingComment: makeComment({ author_username: 'chair1' }),
    });
    await expect(service.updateComment('member1', '10', 'Новый текст')).rejects.toThrow(ForbiddenException);
    await expect(service.deleteComment('member1', '10')).rejects.toThrow(ForbiddenException);
    expect(commentRepo.updateBody).not.toHaveBeenCalled();
    expect(commentRepo.softDelete).not.toHaveBeenCalled();
  });

  it('возвращает NotFound при обращении к несуществующему сообщению или нечисловому идентификатору', async () => {
    const { service, commentRepo } = makeFixture({ existingComment: null });
    await expect(service.updateComment('member1', '999', 'Новый текст')).rejects.toThrow(NotFoundException);
    await expect(service.deleteComment('member1', '999')).rejects.toThrow(NotFoundException);

    commentRepo.findById.mockClear();
    await expect(service.updateComment('member1', 'not-a-number', 'Новый текст')).rejects.toThrow(NotFoundException);
    await expect(service.deleteComment('member1', 'not-a-number')).rejects.toThrow(NotFoundException);
    expect(commentRepo.findById).not.toHaveBeenCalled();
  });

  it('разрешает автору редактировать и удалять собственное сообщение с публикацией сигнала', async () => {
    const { service, commentRepo, chainChanges } = makeFixture();
    const updated = await service.updateComment('member1', '10', 'Исправленный текст @chair1');
    expect(updated.body).toBe('Исправленный текст @chair1');
    expect(commentRepo.updateBody).toHaveBeenCalledWith(expect.any(String), '10', 'Исправленный текст @chair1', ['chair1']);

    const removed = await service.deleteComment('member1', '10');
    expect(removed).toBe(true);
    expect(chainChanges.publishLocal).toHaveBeenCalledWith('agenda_comments', '42');
  });

  it('возвращает список членов совета с председателем первым и сортировкой по ФИО', async () => {
    const { service } = makeFixture();
    const members = await service.getCouncilMembers();
    expect(members.map((m) => m.username)).toEqual(['chair1', 'member1', 'member2']);
    expect(members[0].role).toBe(CouncilMemberRole.CHAIRMAN);
  });

  it('отмечает обсуждение прочитанным и публикует сигнал agenda_comment_reads', async () => {
    const { service, commentRepo, chainChanges } = makeFixture();
    await service.markRead('member2', 42);
    expect(commentRepo.markRead).toHaveBeenCalledWith(expect.any(String), 42, 'member2');
    expect(chainChanges.publishLocal).toHaveBeenCalledWith('agenda_comment_reads', '42', { username: 'member2' });
  });
});
