import { BlockchainActionHistoryService } from './blockchain-action-history.service';

/**
 * История действий переехала из обозревателя парсера в собственную базу узла.
 * Проверяем то, что при переезде легко потерять:
 *   1. запрос отдаёт последнее действие — вызывающие берут первый результат;
 *   2. плоский запрос обозревателя разбирается правильно: `receiver` — поле
 *      действия, `data.document.doc_hash` — путь внутрь полезной нагрузки;
 *   3. поле, не входящее в набор колонок действия, попадает в условие по
 *      полезной нагрузке, а не отбрасывается молча;
 *   4. пустой результат отдаётся как null, а не как исключение — вызывающая
 *      сторона трактует это как «парсер ещё не проиндексировал».
 */
describe('BlockchainActionHistoryService', () => {
  const findMany = jest.fn();
  const service = new BlockchainActionHistoryService({ findMany } as any);

  beforeEach(() => {
    findMany.mockReset();
    findMany.mockResolvedValue({ results: [], page: 1, limit: 10, total: 0 });
  });

  it('отдаёт последнее действие под фильтр', async () => {
    findMany.mockResolvedValue({
      results: [{ account: 'soviet', name: 'newsubmitted' }],
      page: 1,
      limit: 1,
      total: 1,
    });

    const action = await service.findLast({ account: 'soviet', name: 'newsubmitted' });

    expect(action).toMatchObject({ account: 'soviet', name: 'newsubmitted' });
    // Запрашивается ровно одна запись: вызывающему нужна последняя, не страница.
    expect(findMany).toHaveBeenCalledWith({ account: 'soviet', name: 'newsubmitted' }, 1, 1);
  });

  it('отсутствие действия отдаёт как null', async () => {
    await expect(service.findLast({ account: 'soviet', name: 'newdecision' })).resolves.toBeNull();
  });

  it('плоский запрос разбирает поля действия и пути внутрь полезной нагрузки', async () => {
    await service.findByQuery(
      { account: 'soviet', name: 'newagreement' },
      { receiver: 'voskhod', 'data.document.doc_hash': 'ABCD' },
      2,
      50
    );

    expect(findMany).toHaveBeenCalledWith(
      {
        account: 'soviet',
        name: 'newagreement',
        receiver: 'voskhod',
        data: { 'document.doc_hash': 'ABCD' },
      },
      2,
      50
    );
  });

  it('неизвестный ключ считает полем полезной нагрузки — так его понимал обозреватель', async () => {
    await service.findByQuery({ account: 'soviet', name: 'newact' }, { package: 'HASH1' });

    expect(findMany).toHaveBeenCalledWith(
      { account: 'soviet', name: 'newact', data: { package: 'HASH1' } },
      1,
      10
    );
  });

  it('пустые значения в запрос не попадают', async () => {
    await service.findByQuery({ account: 'soviet', name: 'newlink' }, { receiver: undefined, package: null });

    expect(findMany).toHaveBeenCalledWith({ account: 'soviet', name: 'newlink' }, 1, 10);
  });

  it('findLast использует быстрый метод репозитория без COUNT(*), когда он реализован', async () => {
    const repoFindLast = jest.fn().mockResolvedValue({ account: 'soviet', name: 'newdecision', block_num: 42 });
    const fastService = new BlockchainActionHistoryService({ findMany, findLast: repoFindLast } as any);

    const action = await fastService.findLast({ account: 'soviet', name: 'newdecision' });

    expect(action).toMatchObject({ account: 'soviet', name: 'newdecision', block_num: 42 });
    expect(repoFindLast).toHaveBeenCalledWith({ account: 'soviet', name: 'newdecision' });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('фолбэк findByPackages дедуплицирует хэши без учёта регистра, отбрасывает пустые и сортирует по block_num/global_sequence DESC', async () => {
    findMany.mockImplementation(async (filter: any) => {
      if (filter.data.package === 'AAA') {
        return {
          results: [
            { block_num: 10, global_sequence: '100', data: { package: 'AAA' } },
            { block_num: 20, global_sequence: '201', data: { package: 'AAA' } },
          ],
          page: 1,
          limit: 1000,
          total: 2,
        };
      }
      return {
        results: [{ block_num: 20, global_sequence: '205', data: { package: 'BBB' } }],
        page: 1,
        limit: 1000,
        total: 1,
      };
    });

    const rows = await service.findByPackages('soviet', 'newact', ['aaa', 'AAA', '', 'bbb']);

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(rows.map((r: any) => r.global_sequence)).toEqual(['205', '201', '100']);
  });
});
