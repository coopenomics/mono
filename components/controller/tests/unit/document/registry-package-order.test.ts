/**
 * Реестр документов: порядок пакетов по последней подписи (C28-107).
 *
 * Что здесь защищается. Реестр показывает пакет строкой заявления. Пакет, по
 * которому совет только что принял решение, обязан стоять выше свежих
 * заявлений, даже если само заявление подписано раньше: сортировка идёт по
 * времени последнего подписанного документа пакета. Это время узел
 * пересчитывает у всех строк пакета при записи любого документа пакета и при
 * переносе соглашений в пакет заявления — запросом по пакету, а не по всей
 * таблице.
 *
 * Реестр случаев: test-registry/documents.registry-package-order.yaml
 */

import { SignedDocumentKyselyRepository } from '~/infrastructure/database/kysely/repositories/signed-document.kysely-repository';
import { recordingKysely } from '../helpers/kysely-recorder';

const COOP = 'voskhod';
const PACKAGE = 'B8F692DB2F249EF036F48A979778C6B7B009569EFE0C7E07CB1214AF5B9CFEC4';

const upsertInput = () =>
  ({
    coopname: COOP,
    packageHash: PACKAGE,
    doc_hash: 'DOC',
    hash: 'DOC',
    username: 'ant',
    status: 'resolved',
    action: 'freedecision',
    registry_id: 600,
    full_title: 'Протокол решения совета',
    content_text: '',
    signers_text: '',
    participants: ['ant'],
    block_num: 1,
    document_created_at: new Date('2026-12-07T12:06:50Z'),
    document_aggregate: null,
    source_action_data: null,
    role: 'decision',
    signed_at: new Date('2026-12-07T12:06:54Z'),
    links: [],
  }) as never;

describe('реестр документов — порядок пакетов', () => {
  it('docs.order.happy.01 список сортируется по последней подписи пакета, затем по подписи строки', async () => {
    const { db, queries } = recordingKysely([{ rows: [] }, { rows: [{ count: '0' }] }]);
    const repo = new SignedDocumentKyselyRepository(db);
    await repo.findAggregates({ coopname: COOP, page: 1, limit: 10 } as never);
    const list = queries[0].sql;
    expect(list).toMatch(/order by "package_signed_at" desc nulls last, "signed_at" desc nulls last, "created_at" desc/);
  });

  it('docs.order.happy.02 запись документа пересчитывает время пакета у всех строк пакета', async () => {
    const { db, queries } = recordingKysely();
    const repo = new SignedDocumentKyselyRepository(db);
    await repo.upsert(upsertInput());
    expect(queries).toHaveLength(2);
    const touch = queries[1];
    expect(touch.sql).toMatch(/^update "signed_documents" set "package_signed_at" = \(select max\("p"\."signed_at"\)/);
    expect(touch.sql).toMatch(/where "p"\."coopname" = \$1 and "p"\."package" = \$2\) where "coopname" = \$3 and "package" = \$4/);
    expect(touch.parameters).toEqual([COOP, PACKAGE, COOP, PACKAGE]);
  });

  it('docs.order.happy.03 перенос соглашений в пакет заявления пересчитывает время этого пакета', async () => {
    const { db, queries } = recordingKysely([{ affected: 2 }]);
    const repo = new SignedDocumentKyselyRepository(db);
    await expect(repo.attachLinkedAgreements(COOP, PACKAGE, ['a1', 'a2'])).resolves.toBe(2);
    expect(queries).toHaveLength(2);
    expect(queries[1].sql).toMatch(/set "package_signed_at"/);
    expect(queries[1].parameters).toEqual([COOP, PACKAGE, COOP, PACKAGE]);
  });

  it('docs.order.side.01 соглашений к переносу нет — время пакета не пересчитывается', async () => {
    const { db, queries } = recordingKysely([{ affected: 0 }]);
    const repo = new SignedDocumentKyselyRepository(db);
    await expect(repo.attachLinkedAgreements(COOP, PACKAGE, ['a1'])).resolves.toBe(0);
    expect(queries).toHaveLength(1);
  });
});
