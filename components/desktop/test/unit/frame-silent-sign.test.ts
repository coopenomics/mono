import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Подпись документа без окна стола (04.12.2026, 487-46): стол спрашивает ядро
 * и подписывает сразу только при ответе «да»; любой сбой — окно подписи.
 */
const get = vi.fn();
vi.mock('axios', () => ({ default: { get: (...args: unknown[]) => get(...args) } }));

import { silentSignAllowed, silentSignUrl } from 'src/widgets/IsolatedAppFrame/model/silent-sign';

const HASH = 'A'.repeat(64);
const HEADERS = { Authorization: 'Bearer member' };

describe('apps.silent-sign — вопрос стола ядру', () => {
  beforeEach(() => get.mockReset());

  it('happy: [apps.silent-sign.happy.02] ядро разрешило — стол подписывает без окна; адрес — пакет рамки', async () => {
    get.mockResolvedValueOnce({ data: { allowed: true } });
    await expect(silentSignAllowed('http://node', '@voskhod/marketplace', HASH, HEADERS)).resolves.toBe(true);
    expect(get).toHaveBeenCalledWith(`http://node/v1/apps-catalog/app-document/${HASH}/silent-sign/voskhod/marketplace`, { headers: HEADERS });
  });

  it('side: [apps.silent-sign.side.02] ядро ответило «нет» или не «true» — окно', async () => {
    for (const data of [{ allowed: false }, { allowed: 'true' }, {}, null]) {
      get.mockResolvedValueOnce({ data });
      await expect(silentSignAllowed('http://node', '@voskhod/marketplace', HASH, HEADERS)).resolves.toBe(false);
    }
  });

  it('break: [apps.silent-sign.break.02] ядро не ответило или имя пакета кривое — окно, запроса нет', async () => {
    get.mockRejectedValueOnce(new Error('timeout'));
    await expect(silentSignAllowed('http://node', '@voskhod/marketplace', HASH, HEADERS)).resolves.toBe(false);
    get.mockReset();
    for (const packageId of ['voskhod/marketplace', '@voskhod/../core', '@Voskhod/x', '']) {
      expect(silentSignUrl('http://node', packageId, HASH)).toBeNull();
      await expect(silentSignAllowed('http://node', packageId, HASH, HEADERS)).resolves.toBe(false);
    }
    expect(get).not.toHaveBeenCalled();
  });
});
