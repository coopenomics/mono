import { IntercoopLinkSyncService } from '~/infrastructure/intercoop/sync/intercoop-link-sync.service';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IDelta } from '~/types/common';

const EDGE_KEY = '1'.repeat(64);

describe('IntercoopLinkSyncService', () => {
  const logger = {
    setContext: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    log: jest.fn(),
  } as unknown as WinstonLoggerService;

  it('дельта удаления intercoop::links помечает запись absent по link_id вместо потери дельты', async () => {
    const linkRepo = {
      markAbsentByLinkId: jest.fn().mockResolvedValue(true),
    } as unknown as IntercoopLinkRepository;
    const service = new IntercoopLinkSyncService(
      linkRepo,
      {} as never,
      logger,
      {} as never,
      {} as never,
    );

    const delta = {
      chain_id: 'a'.repeat(64),
      block_num: 55,
      block_id: 'b'.repeat(64),
      block_time: '2026-12-30T10:00:00.000Z',
      present: false,
      code: 'intercoop',
      scope: 'voskhod',
      table: 'links',
      primary_key: '123456789',
      value: {},
    } as IDelta;

    const result = await service.processDelta(delta);
    expect(linkRepo.markAbsentByLinkId).toHaveBeenCalledWith('123456789', 55);
    expect(result).toEqual({
      created: false,
      updated: true,
      blockchainId: '123456789',
      blockNum: 55,
    });
    expect(EDGE_KEY).toHaveLength(64);
  });

  it('дельта удаления без найденной записи не падает и логирует ошибку', async () => {
    const linkRepo = {
      markAbsentByLinkId: jest.fn().mockResolvedValue(false),
    } as unknown as IntercoopLinkRepository;
    const service = new IntercoopLinkSyncService(
      linkRepo,
      {} as never,
      logger,
      {} as never,
      {} as never,
    );

    const result = await service.processDelta({
      block_num: 56,
      present: false,
      table: 'links',
      primary_key: '999',
      value: {},
    } as IDelta);

    expect(result).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('link_id=999'));
  });
});
