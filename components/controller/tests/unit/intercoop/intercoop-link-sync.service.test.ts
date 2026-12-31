import { IntercoopLinkStatus } from '@coopenomics/intercoop';
import { INTERCOOP_LINK_CHANGED_EVENT } from '~/domain/intercoop/events/intercoop.events';
import { IntercoopLinkSyncService } from '~/infrastructure/intercoop/sync/intercoop-link-sync.service';
import {
  IntercoopLinkAbsentResult,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IDelta } from '~/types/common';

const EDGE_KEY = '1'.repeat(64);
const UINT64_HIGH_BIT_LINK_ID = '18446744073709551615';

describe('IntercoopLinkSyncService', () => {
  const logger = {
    setContext: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    log: jest.fn(),
  } as unknown as WinstonLoggerService;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('дельта удаления intercoop::links помечает запись absent по scope + uint64 link_id', async () => {
    const linkRepo = {
      markAbsentByLinkId: jest.fn().mockResolvedValue(IntercoopLinkAbsentResult.UPDATED),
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
      primary_key: UINT64_HIGH_BIT_LINK_ID,
      value: {},
    } as IDelta;

    const result = await service.processDelta(delta);
    expect(linkRepo.markAbsentByLinkId).toHaveBeenCalledWith('voskhod', UINT64_HIGH_BIT_LINK_ID, 55);
    expect(result).toEqual({
      created: false,
      updated: true,
      blockchainId: UINT64_HIGH_BIT_LINK_ID,
      blockNum: 55,
    });
    expect(EDGE_KEY).toHaveLength(64);
  });

  it('устаревшая дельта удаления (block_num < текущего) пропускается без ошибки', async () => {
    const linkRepo = {
      markAbsentByLinkId: jest.fn().mockResolvedValue(IntercoopLinkAbsentResult.STALE),
    } as unknown as IntercoopLinkRepository;
    const service = new IntercoopLinkSyncService(
      linkRepo,
      {} as never,
      logger,
      {} as never,
      {} as never,
    );

    const result = await service.processDelta({
      block_num: 40,
      present: false,
      scope: 'voskhod',
      table: 'links',
      primary_key: '123456789',
      value: {},
    } as IDelta);

    expect(result).toEqual({
      created: false,
      updated: false,
      blockchainId: '123456789',
      blockNum: 40,
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('дельта удаления без найденной записи не падает и логирует ошибку', async () => {
    const linkRepo = {
      markAbsentByLinkId: jest.fn().mockResolvedValue(IntercoopLinkAbsentResult.NOT_FOUND),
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
      scope: 'voskhod',
      table: 'links',
      primary_key: '999',
      value: {},
    } as IDelta);

    expect(result).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('link_id=999'));
  });

  it('дельта удаления передаёт в INTERCOOP_LINK_CHANGED_EVENT edge_key, previous_status и CLOSED', async () => {
    const emit = jest.fn();
    const linkRepo = {
      findAllByCoopname: jest.fn().mockResolvedValue([
        {
          link_id: '77',
          edge_key: EDGE_KEY,
          status: IntercoopLinkStatus.SUSPENDED,
          enabled_apps: ['marketplace'],
        },
      ]),
      markAbsentByLinkId: jest.fn().mockResolvedValue(IntercoopLinkAbsentResult.UPDATED),
    } as unknown as IntercoopLinkRepository;
    const service = new IntercoopLinkSyncService(
      linkRepo,
      {} as never,
      logger,
      { emit } as never,
      {} as never,
    );

    await service.processDelta({
      block_num: 90,
      present: false,
      scope: 'voskhod',
      table: 'links',
      primary_key: '77',
      value: {},
    } as IDelta);

    expect(emit).toHaveBeenCalledWith(
      INTERCOOP_LINK_CHANGED_EVENT,
      expect.objectContaining({
        coopname: 'voskhod',
        edge_key: EDGE_KEY,
        previous_status: IntercoopLinkStatus.SUSPENDED,
        status: IntercoopLinkStatus.CLOSED,
        enabled_apps: ['marketplace'],
      }),
    );
  });
});
