import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { SberkassaRemote } from '~/extensions/apps-catalog-proxy/application/services/sberkassa.remote';
import {
  AppPortSberkassaDesktopGrants,
  SBERKASSA_DESKTOP_GRANTS_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-sberkassa-desktop-grants';

describe('порты и обратный вызов «Сберкассы» (@voskhod/sberkassa)', () => {
  function makeRemote() {
    const payments = {
      findByHash: jest.fn(async () => ({
        id: 'p1',
        expired_at: '2026-12-30T21:00:00.000Z',
        created_at: '2026-12-30T20:00:00.000Z',
      })),
      list: jest.fn(async () => ({
        items: [{ id: 'p1', created_at: '2026-12-30T20:00:00.000Z' }],
        total: 1,
      })),
      update: jest.fn(async () => ({ id: 'p1', completed_at: '2026-12-30T20:30:00.000Z' })),
    };
    const messageChannel = { publish: jest.fn(async () => undefined) };
    const remote = new SberkassaRemote(payments as never, messageChannel as never);
    return { remote, payments, messageChannel };
  }

  it('happy: findByHash и list возвращают платежи с датами Date', async () => {
    const { remote } = makeRemote();

    const payment = (await remote.call('@voskhod/sberkassa', 'sberkassaPayments', 'findByHash', ['h1'])) as {
      id: string;
      expired_at: Date;
      created_at: Date;
    };
    expect(payment.id).toBe('p1');
    expect(payment.expired_at).toBeInstanceOf(Date);
    expect(payment.created_at).toBeInstanceOf(Date);

    const page = (await remote.call('@voskhod/sberkassa', 'sberkassaPayments', 'list', [{}, {}])) as {
      items: Array<{ created_at: Date }>;
    };
    expect(page.items[0].created_at).toBeInstanceOf(Date);
  });

  it('side: notifyOrderStatus сообщает шлюзу о подтверждённом платеже и требует id и status', async () => {
    const { remote, messageChannel } = makeRemote();

    await expect(
      remote.call('@voskhod/sberkassa', 'sberkassaPayments', 'notifyOrderStatus', [{ id: 'p1', status: 'paid' }]),
    ).resolves.toBeNull();
    expect(messageChannel.publish).toHaveBeenCalledWith(expect.stringMatching(/:orderStatusUpdate$/), {
      id: 'p1',
      status: 'paid',
    });

    await expect(
      remote.call('@voskhod/sberkassa', 'sberkassaPayments', 'notifyOrderStatus', [{ id: '', status: 'paid' }]),
    ).rejects.toThrow();
  });

  it('break: чужой пакет, чужой порт и неизвестный метод получают отказ', async () => {
    const { remote } = makeRemote();

    await expect(
      remote.call('@voskhod/marketplace', 'sberkassaPayments', 'list', [{}, {}]),
    ).rejects.toThrow();
    await expect(
      remote.call('@voskhod/sberkassa', 'otherPort' as never, 'list', []),
    ).rejects.toThrow();
    await expect(
      remote.call('@voskhod/sberkassa', 'sberkassaPayments', 'unknown', []),
    ).rejects.toThrow();
  });

  it('happy: обратный вызов прав стола отдаёт ответ приложения и помнит последний без контейнера', async () => {
    const notConnected = {
      callAppPort: jest.fn(async () => {
        throw new AppPortNotConnectedError('not connected');
      }),
    } as never;
    const connected = {
      callAppPort: jest.fn(async (port: string, method: string) => {
        if (port === SBERKASSA_DESKTOP_GRANTS_PORT && method === 'resolveGrants') {
          return ['Sberkassa:read', 'Sberkassa:sync'];
        }
        return null;
      }),
    } as never;

    const connectedGrants = new AppPortSberkassaDesktopGrants(connected);
    await expect(connectedGrants.resolveGrants({ coopname: 'voskhod', username: 'alice' })).resolves.toEqual([
      'Sberkassa:read',
      'Sberkassa:sync',
    ]);
    await expect(new AppPortSberkassaDesktopGrants(notConnected).resolveGrants({ coopname: 'voskhod', username: 'alice' })).resolves.toEqual([]);
  });
});
