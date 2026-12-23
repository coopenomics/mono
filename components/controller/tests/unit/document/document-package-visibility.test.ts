/**
 * Выдача пакета документов по правам (решение владельца 17.11.2026).
 *
 * Пакет заказа Стола заказов один: заявление заказчика о возврате паевого
 * взноса имуществом, протокол совета, акт приёмки (поставщик и оператор) и акт
 * выдачи (заказчик и оператор). Совет видит пакет целиком, пайщик — только
 * полагающиеся ему документы: чужой документ не выдаётся ни при каком запросе.
 */
import { DocumentService } from '~/application/document/services/document.service';
import { DocumentInteractor } from '~/application/document/interactors/document.interactor';
import {
  isSearchRowVisibleTo,
  packageParticipants,
  packageVisibleTo,
} from '~/domain/document/services/document-package-visibility';

/** Агрегат документа: номер шаблона, субъект и подписанты. */
const doc = (registry_id: number, subject: string, signers: string[]) => ({
  hash: `H${registry_id}`,
  document: { hash: `H${registry_id}`, meta: { registry_id, username: subject }, signatures: signers.map((signer) => ({ signer })) },
});

const ORDER_PACKAGE = {
  statement: { action: {}, documentAggregate: doc(1113, 'ekaterina', ['ekaterina']) },
  decision: { action: {}, documentAggregate: doc(1114, 'ekaterina', ['chairman']), votes_for: [], votes_against: [] },
  acts: [
    { action: {}, documentAggregate: doc(1104, 'sidorov', ['sidorov', 'chairkrg']) },
    { action: {}, documentAggregate: doc(1115, 'ekaterina', ['ekaterina', 'chairkrg']) },
  ],
  links: [],
} as any;

const registries = (pack: any): number[] => [
  pack.statement?.documentAggregate?.document?.meta?.registry_id,
  pack.decision?.documentAggregate?.document?.meta?.registry_id,
  ...pack.acts.map((a: any) => a.documentAggregate.document.meta.registry_id),
  ...pack.links.map((l: any) => l.document.meta.registry_id),
].filter(Boolean);

describe('documents.package-visibility — пакет один, документы выдаются по правам', () => {
  it('участники пакета — владелец заявления, субъекты и подписанты всех документов', () => {
    expect(packageParticipants(ORDER_PACKAGE, 'ekaterina').sort()).toEqual(['chairkrg', 'chairman', 'ekaterina', 'sidorov']);
  });

  it('заказчик: своё заявление, протокол по нему и акт выдачи; акта приёмки поставщика нет', () => {
    expect(registries(packageVisibleTo(ORDER_PACKAGE, 'ekaterina', 'ekaterina'))).toEqual([1113, 1114, 1115]);
  });

  it('поставщик: только подписанный им акт приёмки — без заявления и протокола заказчика', () => {
    const pack = packageVisibleTo(ORDER_PACKAGE, 'ekaterina', 'sidorov');
    expect(pack.statement).toBeNull();
    expect(pack.decision).toBeNull();
    expect(registries(pack)).toEqual([1104]);
  });

  it('оператор участка: оба подписанных им акта, заявление и протокол заказчика — нет', () => {
    expect(registries(packageVisibleTo(ORDER_PACKAGE, 'ekaterina', 'chairkrg'))).toEqual([1104, 1115]);
  });

  it('посторонний пайщик: пустой пакет', () => {
    expect(registries(packageVisibleTo(ORDER_PACKAGE, 'ekaterina', 'ivanpetrov'))).toEqual([]);
  });

  it('поиск: поставщик не видит чужое заявление и протокол пакета, но видит свой акт', () => {
    // Строка заявления заказчика (participants включает поставщика из-за акта).
    expect(isSearchRowVisibleTo(ORDER_PACKAGE, 'ekaterina', 'sidorov')).toBe(false);
    expect(isSearchRowVisibleTo(ORDER_PACKAGE, 'ekaterina', 'ekaterina')).toBe(true);
    // Отдельная строка акта приёмки (role=act): в statement лежит сам акт поставщика.
    const actRowAggregate = {
      statement: { action: {}, documentAggregate: doc(1104, 'sidorov', ['sidorov', 'chairkrg']) },
      decision: null,
      acts: [],
      links: [],
    } as any;
    expect(isSearchRowVisibleTo(actRowAggregate, 'ekaterina', 'sidorov')).toBe(true);
    expect(isSearchRowVisibleTo(actRowAggregate, 'ekaterina', 'chairkrg')).toBe(true);
    expect(isSearchRowVisibleTo(actRowAggregate, 'ekaterina', 'ivanpetrov')).toBe(false);
  });
});

describe('documents.package-visibility — выдача реестра', () => {
  function world() {
    // Реестр отдаёт пакеты вместе со строками журнала: по строке — название, дата подписи и роль документа.
    const repository = {
      findAggregates: jest.fn(async () => ({
        items: [ORDER_PACKAGE],
        owners: ['ekaterina'],
        hashes: ['hash-1'],
        rows: [{ registry_id: 1113, full_title: 'Заявление заказчика', signed_at: null, role: 'statement' }],
        total: 1,
      })),
    };
    const interactor = new DocumentInteractor({} as any, {} as any, {} as any, repository as any);
    return { service: new DocumentService(interactor), repository };
  }

  it('пайщику реестр отдаёт пакет в полагающемся ему составе и называет строку по его акту', async () => {
    const { service } = world();
    const page = await service.getDocumentsAggregate({ username: 'sidorov', filter: {}, type: 'newsubmitted', page: 1, limit: 10 } as any);
    expect(registries(page.items[0])).toEqual([1104]);
    expect((page.items[0] as any).title).not.toContain('Заявление');
  });

  it('совету (охват кооператива) пакет отдаётся целиком', async () => {
    const { service, repository } = world();
    const coopname = (require('~/config/config').default as { coopname: string }).coopname;
    const page = await service.getDocumentsAggregate({ username: coopname, filter: {}, type: 'newsubmitted', page: 1, limit: 10 } as any);
    expect(repository.findAggregates).toHaveBeenCalledWith(expect.objectContaining({ username: undefined }));
    expect(registries(page.items[0])).toEqual([1113, 1114, 1104, 1115]);
  });
});
