/**
 * Порт, который приложение даёт ядру и другим приложениям (01.12.2026):
 * впускается только посредник узла по входящему токену, вызываются только
 * перечисленные методы, отказ реализации передаётся с кодом.
 */
import { HttpException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { AppPortRefusal, AppPortsProviderController, type AppPortsProviderOptions } from './app-ports.provider';

class LookupService {
  async countries(): Promise<string[]> {
    return ['Russia'];
  }
  async findByInn(country: string, inn: string): Promise<{ inn: string } | null> {
    if (inn === '000') throw new AppPortRefusal(409, 'DADATA_KEY_MISSING', 'ключ DaData не задан');
    return { inn };
  }
  async dropAll(): Promise<void> {}
}

function controller(token = 'api_secret'): AppPortsProviderController {
  const options: AppPortsProviderOptions = {
    inboundToken: token,
    ports: [{ port: 'organization-lookup', methods: ['countries', 'findByInn'], provider: LookupService }],
  };
  const impl = new LookupService();
  const moduleRef = { get: () => impl } as unknown as ModuleRef;
  return new AppPortsProviderController(options, moduleRef);
}

async function statusOf(promise: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  try {
    return { status: 200, body: await promise };
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() };
    throw e;
  }
}

describe('порт приложения-поставщика', () => {
  it('happy: посредник с входящим токеном вызывает разрешённый метод — ответ { result }', async () => {
    expect(await controller().call('organization-lookup', 'findByInn', { args: ['Russia', '7707083893'] }, 'Bearer api_secret')).toEqual({
      result: { inn: '7707083893' },
    });
  });

  it('break: без токена или с чужим токеном — 401, реализация не вызывается', async () => {
    expect((await statusOf(controller().call('organization-lookup', 'countries', {}, undefined))).status).toBe(401);
    expect((await statusOf(controller().call('organization-lookup', 'countries', {}, 'Bearer api_other'))).status).toBe(401);
    expect((await statusOf(controller('').call('organization-lookup', 'countries', {}, 'Bearer '))).status).toBe(401);
  });

  it('break: метод вне списка (даже существующий у класса) и чужой порт — 404', async () => {
    expect((await statusOf(controller().call('organization-lookup', 'dropAll', {}, 'Bearer api_secret'))).status).toBe(404);
    expect((await statusOf(controller().call('organization-lookup', 'constructor', {}, 'Bearer api_secret'))).status).toBe(404);
    expect((await statusOf(controller().call('payments', 'countries', {}, 'Bearer api_secret'))).status).toBe(404);
  });

  it('side: отказ реализации передаётся посреднику со своим статусом и кодом', async () => {
    const res = await statusOf(controller().call('organization-lookup', 'findByInn', { args: ['Russia', '000'] }, 'Bearer api_secret'));
    expect(res).toEqual({ status: 409, body: { code: 'DADATA_KEY_MISSING', message: 'ключ DaData не задан', params: {} } });
  });
});
