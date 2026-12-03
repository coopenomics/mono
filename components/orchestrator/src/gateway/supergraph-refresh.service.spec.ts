/**
 * Причины исключения приложений из схемы шлюза (03.12.2026): сервис
 * пересборки отдаёт их по пакету, список установленных оркестратора передаёт
 * их ядру, страница приложения на столе показывает причину.
 */
import { SupergraphRefreshService } from './supergraph-refresh.service';

const manager = (excluded?: Array<{ name: string; packageId?: string; reason: string }>) => ({
  forceRefresh: async () => false,
  forceRecompose: async () => undefined,
  ...(excluded ? { excluded: () => excluded } : {}),
});

describe('SupergraphRefreshService.excludedReasons', () => {
  it('happy: исключённое приложение — причина по имени пакета', () => {
    const service = new SupergraphRefreshService();
    service.attach(manager([{ name: 'voskhod-ku', packageId: '@voskhod/ku', reason: 'тип без приставки' }]));
    expect(service.excludedReasons()).toEqual(new Map([['@voskhod/ku', 'тип без приставки']]));
  });

  it('side: шлюз ещё не собрал схему — причин нет', () => {
    expect(new SupergraphRefreshService().excludedReasons().size).toBe(0);
  });

  it('side: запись без пакета (ядро) в карту не попадает', () => {
    const service = new SupergraphRefreshService();
    service.attach(manager([{ name: 'core', reason: 'недоступно' }]));
    expect(service.excludedReasons().size).toBe(0);
  });

  it('side: менеджер без списка исключённых — причин нет', () => {
    const service = new SupergraphRefreshService();
    service.attach(manager());
    expect(service.excludedReasons().size).toBe(0);
  });
});
