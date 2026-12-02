/**
 * Порт «Робота совета» через приложение каталога (02.12.2026, 487-49):
 * Стол заказов зовёт робота по номеру решения; без приложения робот
 * «выключен», и решение принимают люди.
 */
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { AppPortSovietRobot, SOVIET_ROBOT_DECISION_TIMEOUT_MS } from '~/extensions/apps-catalog-proxy/application/services/app-port-soviet-robot';

const REQUEST = { coopname: 'voskhod', decision_id: 42, decision_type: 'mktissue', decision_hash: 'ab'.repeat(32), username: 'ivanov' };

describe('порт «Робота совета» через приложение каталога', () => {
  it('happy: решение — вызов порта soviet-robot с пределом прохода робота, исход приложения как есть', async () => {
    const catalog = { callAppPort: jest.fn(async (_p: string, method: string) => (method === 'isEnabled' ? true : { outcome: 'authorized', tx_hash: 'tx1' })) };
    const port = new AppPortSovietRobot(catalog as any);
    await expect(port.isEnabled()).resolves.toBe(true);
    await expect(port.requestDecision(REQUEST)).resolves.toEqual({ outcome: 'authorized', tx_hash: 'tx1' });
    expect(catalog.callAppPort).toHaveBeenLastCalledWith('soviet-robot', 'requestDecision', [REQUEST], undefined, SOVIET_ROBOT_DECISION_TIMEOUT_MS);
  });

  it('side: приложения нет — робот выключен, решение ручное', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('soviet-robot'); }) };
    const port = new AppPortSovietRobot(catalog as any);
    await expect(port.isEnabled()).resolves.toBe(false);
    await expect(port.requestDecision(REQUEST)).resolves.toEqual({ outcome: 'manual' });
  });

  it('break: приложение упало или ответило без исхода — отказ вызывающему, Стол заказов переходит к решению людей', async () => {
    const failing = new AppPortSovietRobot({ callAppPort: jest.fn(async () => { throw new Error('timeout of 30000ms exceeded'); }) } as any);
    await expect(failing.requestDecision(REQUEST)).rejects.toThrow('timeout');
    const empty = new AppPortSovietRobot({ callAppPort: jest.fn(async () => null) } as any);
    await expect(empty.requestDecision(REQUEST)).rejects.toThrow('без исхода');
  });
});
