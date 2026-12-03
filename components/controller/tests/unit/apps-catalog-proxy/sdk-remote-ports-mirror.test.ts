/**
 * Зеркало каталога портов в SDK приложений (03.12.2026, 487-46).
 *
 * Объект порта в приложении отвечает только на методы из `REMOTE_PORT_METHODS`
 * SDK, а ядро впускает только методы своего каталога. Разойдутся списки —
 * перенесённый код «Стола заказов» получит отказ на вызове, который в монолите
 * работал. Даты по сети приходят строкой; объект порта возвращает их `Date`,
 * как порт в монолите.
 */
import { REMOTE_PORTS } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';
import { createRequire } from 'node:module';

// SDK берётся собранным пакетом, как его получает приложение. Контроллер
// зависит от SDK через каркас расширений, поэтому путь идёт от каркаса.
const sdk = createRequire(require.resolve('@coopenomics/extension-kit'))('@coopenomics/extension-sdk') as {
  REMOTE_PORT_DATES: Record<string, Record<string, readonly string[]>>;
  REMOTE_PORT_METHODS: Record<string, readonly string[]>;
  REMOTE_PORT_TOKENS: Record<string, symbol>;
  remotePort: (client: unknown, port: string) => object;
  reviveDates: <T>(value: T, paths: readonly string[]) => T;
};
const { REMOTE_PORT_DATES, REMOTE_PORT_METHODS, REMOTE_PORT_TOKENS, remotePort, reviveDates } = sdk;

describe('зеркало портов ядра в SDK приложений', () => {
  it('happy: каждый порт SDK есть в каталоге ядра с тем же набором методов', () => {
    for (const [port, methods] of Object.entries(REMOTE_PORT_METHODS)) {
      expect([port, [...(REMOTE_PORTS as Record<string, readonly string[]>)[port] ?? []].sort()]).toEqual([port, [...methods].sort()]);
    }
  });

  it('happy: у каждого порта SDK есть токен, токены портов «Стола заказов» совпадают с innercoop', () => {
    expect(Object.keys(REMOTE_PORT_TOKENS).sort()).toEqual(Object.keys(REMOTE_PORT_METHODS).sort());
    expect(REMOTE_PORT_TOKENS.paymentDesk).toBe(Symbol.for('Innercoop.CorePort.PaymentDesk'));
    expect(REMOTE_PORT_TOKENS.coopAuthorities).toBe(Symbol.for('Innercoop.CorePort.PowersOfAttorney'));
    expect(REMOTE_PORT_TOKENS.expenseChassis).toBe(Symbol.for('Innercoop.CrossPlugin.ExpenseChassis'));
  });

  it('happy: даты в ответе — Date по путям: поле, элементы страницы, элементы массива', () => {
    const page: any = reviveDates({ items: [{ created_at: '2026-12-03T10:00:00.000Z', decided_at: null }], totalCount: 1 }, ['items[].created_at', 'items[].decided_at']);
    expect(page.items[0].created_at).toEqual(new Date('2026-12-03T10:00:00.000Z'));
    expect(page.items[0].decided_at).toBeNull();
    const plans: any = reviveDates([{ dueDate: '2026-12-10T00:00:00.000Z', paidAt: null }], ['[].dueDate', '[].paidAt']);
    expect(plans[0].dueDate).toBeInstanceOf(Date);
    expect(plans[0].paidAt).toBeNull();
  });

  it('side: пустой ответ, пустая строка и отсутствующее поле остаются как есть', () => {
    expect(reviveDates(null, ['created_at'])).toBeNull();
    expect(reviveDates({ created_at: '' }, ['created_at'])).toEqual({ created_at: '' });
    expect(reviveDates({ items: undefined }, ['items[].created_at'])).toEqual({ items: undefined });
  });

  it('happy: объект порта восстанавливает даты ответа ядра; порт без дат отдаёт ответ как есть', async () => {
    const client = { call: jest.fn(async (_port: string, method: string) => (method === 'getPayoutRequest' ? { hash: 'h', created_at: '2026-12-03T10:00:00.000Z' } : ['a'])) };
    const desk = remotePort(client, 'paymentDesk') as any;
    const payout = await desk.getPayoutRequest('h');
    expect(payout.created_at).toBeInstanceOf(Date);
    expect(client.call).toHaveBeenCalledWith('paymentDesk', 'getPayoutRequest', ['h']);
    expect(await desk.confirmers()).toEqual(['a']);
  });

  it('break: в таблице дат только порты и методы, которые SDK открывает', () => {
    for (const [port, methods] of Object.entries(REMOTE_PORT_DATES)) {
      for (const method of Object.keys(methods ?? {})) {
        expect((REMOTE_PORT_METHODS as Record<string, readonly string[]>)[port]).toContain(method);
      }
    }
  });
});
