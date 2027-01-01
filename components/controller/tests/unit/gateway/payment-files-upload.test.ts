import { createHash } from 'crypto';
import { PaymentFilesService } from '~/application/gateway/services/payment-files.service';

describe('PaymentFilesService.uploadProof — чек только в кооперативе платежа', () => {
  const PAYMENT_HASH = 'a'.repeat(64);
  const payment = { id: 'p-1', hash: PAYMENT_HASH, coopname: 'voskhod' };

  function build() {
    const bucket = {
      put: jest.fn(async () => undefined),
      getReadUrl: jest.fn(async () => 'https://files/x'),
    };
    const files = {
      findByChecksum: jest.fn(async () => null),
      create: jest.fn(async (data: any) => ({ ...data, id: 1 })),
      findByPayment: jest.fn(async () => [{ id: 1 }]),
    };
    const payments = {
      findByHash: jest.fn(async (hash: string) => (hash === PAYMENT_HASH ? payment : null)),
      update: jest.fn(async () => null),
    };
    return {
      service: new PaymentFilesService(bucket as any, files as any, payments as any),
      bucket,
      files,
    };
  }

  function input(overrides: Record<string, unknown> = {}) {
    const body = Buffer.from('proof');
    return {
      coopname: 'voskhod',
      payment_hash: PAYMENT_HASH,
      mime_type: 'application/pdf',
      size_bytes: body.byteLength,
      checksum_sha256: createHash('sha256').update(body).digest('hex'),
      content_base64: body.toString('base64'),
      ...overrides,
    } as any;
  }

  it('чужой кооператив в запросе — платёж не найден, файл не сохраняется', async () => {
    const { service, bucket, files } = build();
    const err = await service.uploadProof(input({ coopname: 'othercoop' }), 'ant').catch((e) => e);
    expect(err).toMatchObject({ code: 'GATEWAY_PAYMENT_NOT_FOUND_BY_HASH' });
    expect(bucket.put).not.toHaveBeenCalled();
    expect(files.create).not.toHaveBeenCalled();
  });

  it('свой кооператив — чек сохраняется и число чеков платежа считается', async () => {
    const { service, bucket, files } = build();
    const result = await service.uploadProof(input(), 'ant');
    expect(result.data.coopname).toBe('voskhod');
    expect(bucket.put).toHaveBeenCalledTimes(1);
    expect(files.create).toHaveBeenCalledTimes(1);
  });
});
