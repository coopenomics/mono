/**
 * Адаптер порта удостоверения кооператива отдаёт идентификатор сети строкой
 * (487-41, стенд 4, 03.12.2026). Узел отвечает на get_info объектом
 * `Checksum256`; посредник портов сверяет `chain_id` документа приложения
 * строгим `!==`, и объект вместо строки отклонял каждый документ сети карт.
 */
jest.mock('~/config/config', () => ({ __esModule: true, default: {} }));
jest.mock('~/application/auth-v2/certificate/cert-key.service', () => ({ CertKeyService: class {} }));

import { Checksum256 } from '@wharfkit/antelope';
import { CoopCredentialInnercoopAdapter } from '~/infrastructure/innercoop/coop-credential-innercoop.adapter';

const CHAIN_ID = 'db79c8409645082749ca50640d6f4ee511575acf26c4e2c8e4748e6bf6a01ed4';

describe('CoopCredentialInnercoopAdapter.getChainId', () => {
  it('приводит Checksum256 из get_info к строке', async () => {
    const blockchain = { getInfo: jest.fn(async () => ({ chain_id: Checksum256.from(CHAIN_ID) })) };
    const adapter = new CoopCredentialInnercoopAdapter({} as any, blockchain as any);

    const id = await adapter.getChainId();

    expect(typeof id).toBe('string');
    expect(id).toBe(CHAIN_ID);
  });

  it('строку из get_info отдаёт как есть', async () => {
    const blockchain = { getInfo: jest.fn(async () => ({ chain_id: CHAIN_ID })) };
    const adapter = new CoopCredentialInnercoopAdapter({} as any, blockchain as any);

    await expect(adapter.getChainId()).resolves.toBe(CHAIN_ID);
  });
});
