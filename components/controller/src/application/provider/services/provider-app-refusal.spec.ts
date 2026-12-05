import axios from 'axios';
import { DomainError } from '@coopenomics/extension-kit';
import { ProviderAppRefusal, ProviderService, providerAppRefusalOf } from './provider.service';
import { config } from '~/config';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const PKG = '@voskhod/marketplace';
const reply = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });

/**
 * Отказ провайдера в подписке на приложение ядро различает по коду (487-55).
 * До 05.12.2026 любой ответ 400 становился «не предлагается каталогом»:
 * «Горожане» видели этот текст за 20 с до появления типа подписки у провайдера.
 * Реестр: test-registry/billing.subscriptions.yaml.
 */
describe('providerAppRefusalOf — причина отказа провайдера', () => {
  it('happy: [bill.happy.487-55-refusal-code] код в теле ответа решает причину, статус не важен', () => {
    expect(providerAppRefusalOf(reply(400, { code: 'APP_NOT_OFFERED', message: 'нет' }))).toBe(ProviderAppRefusal.NOT_OFFERED);
    expect(providerAppRefusalOf(reply(503, { code: 'CATALOG_UNAVAILABLE', message: 'нет' }))).toBe(ProviderAppRefusal.CATALOG_UNAVAILABLE);
    expect(providerAppRefusalOf(reply(400, { code: 'SOMETHING_NEW', message: 'нет' }))).toBeNull();
  });

  it('break: [bill.break.487-55-validation-not-offered] отказ проверки входа (400 со списком строк) — не «не предлагается каталогом»', () => {
    expect(providerAppRefusalOf(reply(400, { message: ['package_id must match /^@…/'] }))).toBeNull();
    expect(providerAppRefusalOf(new Error('ECONNREFUSED'))).toBeNull();
    expect(providerAppRefusalOf(null)).toBeNull();
  });

  it('side: [bill.side.487-55-legacy-provider] провайдер до 487-55: 400 со строкой — пакета нет; 503 без кода — каталог не ответил', () => {
    expect(providerAppRefusalOf(reply(400, { message: `Приложение ${PKG} не предлагается каталогом` }))).toBe(ProviderAppRefusal.NOT_OFFERED);
    expect(providerAppRefusalOf(reply(503, { message: 'Service Unavailable' }))).toBe(ProviderAppRefusal.CATALOG_UNAVAILABLE);
  });
});

describe('ProviderService.subscribeApp — отказ с кодом ядра', () => {
  const build = () => new ProviderService({} as any, {} as any, { listLatestFor: jest.fn() } as any);
  beforeEach(() => {
    (config as any).provider_base_url = 'http://provider:3000';
    (config as any).server_secret = 'SECRET';
  });
  afterEach(() => jest.clearAllMocks());

  const refusalCode = async (error: unknown): Promise<{ code: string; status: number }> => {
    mockedAxios.post.mockRejectedValue(error);
    try {
      await build().subscribeApp('coop1', PKG);
    } catch (e) {
      if (e instanceof DomainError) return { code: e.code, status: e.getStatus() };
      throw e;
    }
    throw new Error('отказа нет');
  };

  it('break: [bill.break.487-55-catalog-down] каталог не ответил провайдеру — PROVIDER_APPS_CATALOG_UNAVAILABLE 503, не «не предлагается»', async () => {
    expect(await refusalCode(reply(503, { code: 'CATALOG_UNAVAILABLE', message: 'нет' }))).toEqual({ code: 'PROVIDER_APPS_CATALOG_UNAVAILABLE', status: 503 });
  });

  it('happy: [bill.happy.487-55-not-offered] пакета нет в каталоге — PROVIDER_APP_NOT_OFFERED', async () => {
    expect(await refusalCode(reply(400, { code: 'APP_NOT_OFFERED', message: 'нет' }))).toEqual({ code: 'PROVIDER_APP_NOT_OFFERED', status: 400 });
  });

  it('side: [bill.side.487-55-other-failure] прочий сбой — PROVIDER_APP_SUBSCRIBE_FAILED с текстом провайдера', async () => {
    expect((await refusalCode(reply(400, { message: ['package_id must match'] }))).code).toBe('PROVIDER_APP_SUBSCRIBE_FAILED');
    expect((await refusalCode(reply(500, { message: 'db down' }))).code).toBe('PROVIDER_APP_SUBSCRIBE_FAILED');
  });
});
