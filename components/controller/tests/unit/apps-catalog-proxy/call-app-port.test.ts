/**
 * Вызов порта приложения из ядра через посредника оркестратора (487-48).
 *
 * Ядро шлёт `{ args }` на служебный маршрут оркестратора с секретом узла и
 * получает `{ result }`. Поставщика нет — отказ с признаком «не подключено»,
 * анкета вступления по нему переходит к ручному вводу. Прочий отказ
 * передаётся с текстом посредника.
 *
 * Реестр случаев: test-registry/apps.catalog-access.yaml (apps.access.app-port.*)
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { configurePlatformSettings } from '@coopenomics/extension-kit';
import {
  AppPortNotConnectedError,
  AppsCatalogHttpService,
} from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';

configurePlatformSettings({ coopname: 'romashka', blockchain: {} } as any);

interface Seen {
  url?: string;
  secret?: string;
  body?: unknown;
}

async function orchestrator(status: number, reply: unknown, seen: Seen): Promise<{ base: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      seen.url = req.url;
      seen.secret = req.headers['server-secret'] as string | undefined;
      seen.body = raw ? JSON.parse(raw) : undefined;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

function service(base: string | undefined): AppsCatalogHttpService {
  const values: Record<string, string | undefined> = { ORCHESTRATOR_URL: base, SERVER_SECRET: 'node-secret' };
  return new AppsCatalogHttpService({ get: (k: string) => values[k] } as any, { getWif: async () => undefined } as any);
}

describe('вызов порта приложения через посредника оркестратора', () => {
  it('happy: ядро передаёт аргументы посреднику с секретом узла, ответ — result', async () => {
    const seen: Seen = {};
    const orch = await orchestrator(200, { result: { short_name: 'ПК «Ромашка»' } }, seen);
    try {
      const result = await service(orch.base).callAppPort('organization-lookup', 'findByInn', ['Russia', '7700000000']);
      expect(result).toEqual({ short_name: 'ПК «Ромашка»' });
      expect(seen.url).toBe('/v1/internal/app-ports/organization-lookup/findByInn');
      expect(seen.secret).toBe('node-secret');
      expect(seen.body).toEqual({ args: ['Russia', '7700000000'] });
    } finally {
      orch.close();
    }
  });

  it('side: поставщика на узле нет — AppPortNotConnectedError', async () => {
    const orch = await orchestrator(503, { code: 'APP_PORT_NOT_CONNECTED', message: 'нет поставщика' }, {});
    try {
      await expect(service(orch.base).callAppPort('organization-lookup', 'countries', [])).rejects.toBeInstanceOf(
        AppPortNotConnectedError,
      );
    } finally {
      orch.close();
    }
  });

  it('side: адрес оркестратора не задан — порт считается не подключённым', async () => {
    await expect(service(undefined).callAppPort('organization-lookup', 'countries', [])).rejects.toBeInstanceOf(
      AppPortNotConnectedError,
    );
  });

  it('break: поставщик отказал — ошибка с текстом посредника, не «не подключено»', async () => {
    const orch = await orchestrator(409, { code: 'DADATA_KEY_MISSING', message: 'ключ DaData не задан' }, {});
    try {
      const error = await service(orch.base)
        .callAppPort('organization-lookup', 'findByInn', ['Russia', '7700000000'])
        .catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(AppPortNotConnectedError);
      expect((error as Error).message).toBe('ключ DaData не задан');
    } finally {
      orch.close();
    }
  });
});
