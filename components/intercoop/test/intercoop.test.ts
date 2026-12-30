import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
  FEDERATION_CLEARING_PORT,
  FEDERATION_ROUTE_PORT,
  FEDERATION_SYNC_PORT,
  GENESIS_LEDGER_HASH,
  INTERCOOP_HOOKS_APP_PORT_NAME,
  INTERCOOP_HOOKS_DISPATCHER,
  INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
  INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
  IntercoopChangeOp,
  IntercoopDocumentFormatVersion,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  assertNoPersonalData,
  buildObligationJcs,
  canonicalJcs,
  edgeIdOf,
  edgeKeyOf,
  findPersonalDataPaths,
  nextLedgerHash,
  parseFederationManifest,
  sha256Hex,
} from '../src';
import {
  appFederationManifestSchema,
  buildOpenApiDocument,
  changelogEnvelopeSchema,
  compatibilityManifestSchema,
  documentBundleSchema,
  holdTicketSchema,
  linkStateAnnouncementSchema,
  wellKnownIntercoopDescriptorSchema,
} from '../src/schemas';

const CHAIN_A = '11'.repeat(32);
const CHAIN_B = '22'.repeat(32);
const DOC_HASH = '33'.repeat(32);
const OP_REF = '44'.repeat(32);

describe('@coopenomics/intercoop — примитивы протокола (99D-4)', () => {
  describe('edgeKeyOf и edgeIdOf', () => {
    it('sha256Hex совпадает байт-в-байт с node:crypto на пустой, короткой, длинной и UTF-8 строках', () => {
      const samples = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'Кооперация v4.0'];
      for (const sample of samples) {
        const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
        expect(sha256Hex(sample)).toBe(expected);
      }
    });

    it('edgeKeyOf нормализует регистр и совпадает с sha256("<chain_id>:<account>") из C++ контракта', () => {
      const upper = 'AA'.repeat(32);
      const key = edgeKeyOf(upper, 'CoopB');
      const expected = createHash('sha256').update(`${'aa'.repeat(32)}:coopb`, 'utf8').digest('hex');
      expect(key).toBe(expected);
      expect(edgeKeyOf('aa'.repeat(32), 'coopb')).toBe(key);
    });

    it('разные chain_id для одного и того же имени аккаунта дают разные edge_key', () => {
      expect(edgeKeyOf(CHAIN_A, 'voskhod')).not.toBe(edgeKeyOf(CHAIN_B, 'voskhod'));
    });

    it('edgeIdOf извлекает 64-битный little-endian PK, совпадающий с Buffer.readBigUInt64LE', () => {
      const edgeKey = edgeKeyOf(CHAIN_A, 'coopb');
      const expected = Buffer.from(edgeKey.slice(0, 16), 'hex').readBigUInt64LE(0).toString();
      expect(edgeIdOf(edgeKey)).toBe(expected);
    });

    it('некорректные chain_id, account или edge_key отклоняются исключением', () => {
      expect(() => edgeKeyOf('short', 'coopb')).toThrow();
      expect(() => edgeKeyOf(CHAIN_A, 'INVALID_NAME_LONG')).toThrow();
      expect(() => edgeIdOf('not-hex')).toThrow();
    });
  });

  describe('canonicalJcs, buildObligationJcs и бегущий хэш H_n', () => {
    it('canonicalJcs детерминированно сортирует ключи по RFC 8785 на всех уровнях вложенности', () => {
      const a = canonicalJcs({ b: 1, a: { d: true, c: 'x' }, arr: [2, 1] });
      const b = canonicalJcs({ arr: [2, 1], a: { c: 'x', d: true }, b: 1 });
      expect(a).toBe('{"a":{"c":"x","d":true},"arr":[2,1],"b":1}');
      expect(a).toBe(b);
    });

    it('canonicalJcs отклоняет невалидные для JSON значения (undefined, NaN, Infinity, BigInt)', () => {
      for (const bad of [undefined, NaN, Infinity, 1n]) {
        expect(() => canonicalJcs(bad)).toThrow(IntercoopError);
        try {
          canonicalJcs(bad);
        } catch (err) {
          expect((err as IntercoopError).code).toBe(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD);
        }
      }
    });

    it('buildObligationJcs и nextLedgerHash совпадают байт-в-байт с C++ lib/core/intercoop/ledger_hash.hpp', () => {
      const jcs = buildObligationJcs({
        amount: '1500.0000 RUB',
        app: 'marketplace',
        creditor_chain_id: CHAIN_B.toUpperCase(),
        creditor_account: 'CoopB',
        debtor_chain_id: CHAIN_A,
        debtor_account: 'coopa',
        doc_hash: DOC_HASH.toUpperCase(),
        op_ref: OP_REF,
        seq: 1,
      });
      expect(jcs).toBe(
        `{"amount":"1500.0000 RUB","app":"marketplace","creditor":"${CHAIN_B}:coopb","debtor":"${CHAIN_A}:coopa","doc_hash":"${DOC_HASH}","op_ref":"${OP_REF}","seq":1}`,
      );

      const h1 = nextLedgerHash(GENESIS_LEDGER_HASH, jcs);
      const expectedH1 = createHash('sha256')
        .update(Buffer.concat([Buffer.from(GENESIS_LEDGER_HASH, 'hex'), Buffer.from(jcs, 'utf8')]))
        .digest('hex');
      expect(h1).toBe(expectedH1);
    });

    it('buildObligationJcs отклоняет некорректные doc_hash, op_ref и имя app типизированным IntercoopError', () => {
      const base = {
        amount: '100.0000 RUB',
        app: 'marketplace',
        creditor_chain_id: CHAIN_B,
        creditor_account: 'coopb',
        debtor_chain_id: CHAIN_A,
        debtor_account: 'coopa',
        doc_hash: DOC_HASH,
        op_ref: OP_REF,
        seq: 1,
      };
      expect(() => buildObligationJcs({ ...base, doc_hash: 'bad-hex' })).toThrow(IntercoopError);
      expect(() => buildObligationJcs({ ...base, op_ref: 'bad-hex' })).toThrow(IntercoopError);
      expect(() => buildObligationJcs({ ...base, app: 'BAD_APP_NAME!' })).toThrow(IntercoopError);
    });
  });

  describe('assertNoPersonalData (FR35, NFR10)', () => {
    it('пропускает обезличенный конверт с кооперативными метаданными и криптографическими полями', () => {
      expect(() =>
        assertNoPersonalData({
          hold_id: 'h-1',
          app: 'marketplace',
          origin_coop: 'coopa',
          origin_chain_id: CHAIN_A,
          public_key: 'PUB_K1_xyz',
          doc_hash: DOC_HASH,
          amount: { amount: '1500.0000', unit: 'RUB' },
          items: [{ offer_hash: OP_REF, qty: '2' }],
        }),
      ).not.toThrow();
    });

    it('отсекает анкетные ПДн пайщиков-физлиц на любом уровне вложенности и в camelCase/snake_case', () => {
      const dirty = {
        order: {
          doc_hash: DOC_HASH,
          buyer: {
            firstName: 'Иван',
            passport_number: '123456',
            nested: [{ phoneNumber: '+79990001122', email: 'ivan@example.org' }],
          },
        },
      };
      const paths = findPersonalDataPaths(dirty);
      expect(paths).toEqual([
        'order.buyer.firstName',
        'order.buyer.passport_number',
        'order.buyer.nested[0].phoneNumber',
        'order.buyer.nested[0].email',
      ]);

      try {
        assertNoPersonalData(dirty, 'federation.route.reserve');
        expect.unreachable('Ожидалось исключение INTERCOOP_PERSONAL_DATA_FORBIDDEN');
      } catch (err) {
        expect(err).toBeInstanceOf(IntercoopError);
        expect((err as IntercoopError).code).toBe(IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN);
        expect((err as IntercoopError).httpStatus).toBe(400);
      }
    });

    it('безопасно обходит циклические ссылки без переполнения стека', () => {
      const obj: Record<string, unknown> = { app: 'marketplace' };
      obj.self = obj;
      expect(() => assertNoPersonalData(obj)).not.toThrow();
    });

    it('отсекает банковские, адресные и предпринимательские анкетные ключи в camelCase', () => {
      const paths = findPersonalDataPaths({
        seller: {
          factAddress: 'г. Москва',
          bankAccount: '40817810000000000000',
          entrepreneurData: { birthday: '1990-01-01' },
        },
      });
      expect(paths).toEqual([
        'seller.factAddress',
        'seller.bankAccount',
        'seller.entrepreneurData',
        'seller.entrepreneurData.birthday',
      ]);
      expect(findPersonalDataPaths({ FIO: 'Иванов И.И.', _phone_: '+7999', first__name: 'Иван', DOB: '1990-01-01' })).toEqual([
        'FIO',
        '_phone_',
        'first__name',
        'DOB',
      ]);
    });
  });

  describe('.strict() Zod-схемы и генератор OpenAPI 3.1', () => {
    it('отклоняет лишние неизвестные поля на ключевых конвертах протокола (.strict())', () => {
      const validEnvelope = {
        seq: '10',
        origin_coop: 'coopa',
        origin_chain_id: CHAIN_A,
        origin_seq: '10',
        hop_count: 0,
        max_hops: 10,
        app: 'marketplace',
        entity_type: 'offer',
        entity_key: 'offer-1',
        op: IntercoopChangeOp.UPSERT,
        dto_version: '1.0',
        payload: { price: '100.0000', unit: 'RUB' },
        payload_hash: DOC_HASH,
        proof: null,
        origin_sig: 'SIG_K1_abc',
        created_at: '2026-12-30T12:00:00.000Z',
      };
      expect(changelogEnvelopeSchema.safeParse(validEnvelope).success).toBe(true);
      expect(changelogEnvelopeSchema.safeParse({ ...validEnvelope, unexpected: 'x' }).success).toBe(false);

      const validTicket = {
        hold_id: 'hold-1',
        app: 'marketplace',
        route_nodes: [
          { chain_id: CHAIN_A, account: 'coopa' },
          { chain_id: CHAIN_B, account: 'coopb' },
        ],
        route_length: 1,
        resource_key: 'offer-1',
        qty: '1',
        amounts_by_edge: [{ edge: edgeKeyOf(CHAIN_B, 'coopb'), amount: '100.0000', unit: 'RUB' }],
        fx_quotes: [
          {
            from_unit: 'RUB',
            to_unit: 'RUB',
            rate: '1',
            quoted_at: '2026-12-30T12:00:00.000Z',
            valid_until: '2026-12-30T12:10:00.000Z',
            oracle_source: 'identity',
          },
        ],
        expires_at: '2026-12-30T12:10:00.000Z',
        signatures: [
          {
            chain_id: CHAIN_B,
            account: 'coopb',
            signature: 'SIG_K1_xyz',
            signed_at: '2026-12-30T12:00:01.000Z',
          },
        ],
      };
      expect(holdTicketSchema.safeParse(validTicket).success).toBe(true);
      expect(holdTicketSchema.safeParse({ ...validTicket, extra: 1 }).success).toBe(false);

      const validManifest = {
        schema_version: COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
        version: 1,
        published_at: '2026-12-30T00:00:00.000Z',
        protocol_min: 1,
        protocol_max: 1,
        jurisdictions: {
          RU: {
            jurisdiction: 'RU',
            allowed_units: ['RUB'],
            core_contracts: {
              intercoop: { allowed_code_hashes: [DOC_HASH] },
            },
          },
        },
        apps: {
          marketplace: {
            app: 'marketplace',
            allowed_dto_versions: ['1.0'],
            contracts: {
              marketplace: { allowed_code_hashes: [OP_REF] },
            },
          },
        },
      };
      expect(compatibilityManifestSchema.safeParse(validManifest).success).toBe(true);
      expect(compatibilityManifestSchema.safeParse({ ...validManifest, rogue: true }).success).toBe(false);

      const validWellKnown = {
        protocol_min: 1,
        protocol_max: 1,
        chain_id: CHAIN_A,
        account: 'coopa',
        public_rpc_url: 'https://rpc.coopa.coop',
        api_base_url: 'https://api.coopa.coop',
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: DOC_HASH,
        apps: [{ app: 'marketplace', dto_versions: ['1.0'] }],
      };
      expect(wellKnownIntercoopDescriptorSchema.safeParse(validWellKnown).success).toBe(true);
      expect(wellKnownIntercoopDescriptorSchema.safeParse({ ...validWellKnown, leaked: 1 }).success).toBe(false);

      const validBundle = {
        format_version: IntercoopDocumentFormatVersion.V2,
        doc_hash: DOC_HASH,
        meta: { registry_id: 1110 },
        html_base64: 'PGh0bWw+PC9odG1sPg==',
        signatures: [],
      };
      expect(documentBundleSchema.safeParse(validBundle).success).toBe(true);
      expect(documentBundleSchema.safeParse({ ...validBundle, secret: 'x' }).success).toBe(false);

      const validLinkState = {
        coop: 'coopa',
        chain_id: CHAIN_A,
        neighbors: [{ peer: 'coopb', peer_chain_id: CHAIN_B, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] }],
        seq: '1',
        timestamp: '2026-12-30T12:00:00.000Z',
        sig: 'SIG_K1_state',
      };
      expect(linkStateAnnouncementSchema.safeParse(validLinkState).success).toBe(true);
      expect(linkStateAnnouncementSchema.safeParse({ ...validLinkState, extra: 1 }).success).toBe(false);
    });

    it('parseFederationManifest и appFederationManifestSchema разбирают coopenomics.federation и отбрасывают мусор', () => {
      const parsed = parseFederationManifest({
        app: 'probe',
        dtoVersions: ['1.0', '1.0', 'bad-ver'],
        ports: ['federation.sync', 'federation.route', 'vault', 'federation.clearing'],
        hooks: ['onSync', 'onRoute', 'onClearingEvent', 'dropAll'],
      });
      expect(parsed).toEqual({
        app: 'probe',
        dtoVersions: ['1.0'],
        ports: ['federation.clearing', 'federation.route', 'federation.sync'],
        hooks: ['onClearingEvent', 'onRoute', 'onSync'],
      });
      expect(appFederationManifestSchema.safeParse(parsed).success).toBe(true);
      expect(parseFederationManifest(undefined)).toBeNull();
      expect(parseFederationManifest({ app: 'BAD NAME', dtoVersions: ['1.0'] })).toBeNull();
      expect(parseFederationManifest({ app: 'probe', dtoVersions: [] })).toBeNull();
    });

    it('buildOpenApiDocument генерирует валидный OpenAPI 3.1.0 со всеми замороженными и v1 маршрутами', () => {
      const doc = buildOpenApiDocument() as {
        openapi: string;
        paths: Record<string, unknown>;
        components: { schemas: Record<string, unknown> };
      };
      expect(doc.openapi).toBe('3.1.0');
      for (const path of [
        '/.well-known/coopenomics-intercoop.json',
        '/intercoop/manifest',
        '/intercoop/documents/{hash}',
        '/intercoop/changes',
        '/intercoop/changes/stream',
        '/intercoop/snapshot',
        '/intercoop/link/propose',
        '/intercoop/link/accept',
        '/intercoop/link/app-enable',
        '/intercoop/link/pause',
        '/intercoop/link/resume',
        '/intercoop/link/suspend',
        '/intercoop/route/reserve',
        '/intercoop/route/commit',
        '/intercoop/route/release',
        '/intercoop/route/compensate',
        '/intercoop/route/command',
        '/intercoop/clearing/confirm',
        '/intercoop/clearing/reconcile',
      ]) {
        expect(doc.paths[path], `отсутствует маршрут ${path}`).toBeDefined();
      }
      expect(doc.components.schemas.HoldTicket).toBeDefined();
      expect(doc.components.schemas.ChangelogEnvelope).toBeDefined();
      expect(doc.components.schemas.CompatibilityManifest).toBeDefined();
    });

    it('DI-токены используют Symbol.for и совпадают с ожидаемыми именами', () => {
      expect(FEDERATION_SYNC_PORT).toBe(Symbol.for('Intercoop.Port.Sync'));
      expect(FEDERATION_ROUTE_PORT).toBe(Symbol.for('Intercoop.Port.Route'));
      expect(FEDERATION_CLEARING_PORT).toBe(Symbol.for('Intercoop.Port.Clearing'));
      expect(INTERCOOP_HOOKS_DISPATCHER).toBe(Symbol.for('Intercoop.HooksDispatcher'));
      expect(INTERCOOP_HOOKS_APP_PORT_NAME).toBe('intercoop-hooks');
      expect(INTERCOOP_HOOK_RESERVE_TIMEOUT_MS).toBe(500);
      expect(INTERCOOP_HOOK_COMMIT_TIMEOUT_MS).toBe(15_000);
    });
  });
});
