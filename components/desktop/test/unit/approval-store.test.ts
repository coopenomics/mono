import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const m = vi.hoisted(() => ({ loadApprovals: vi.fn() }));
vi.mock('../../extensions/chairman/entities/Approval/api', () => ({
  api: { loadApprovals: m.loadApprovals },
}));

const { useApprovalStore } = await import(
  '../../extensions/chairman/entities/Approval/model/store'
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('useApprovalStore.loadApprovals', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    m.loadApprovals.mockReset();
  });

  it('side: ответ прежнего запроса, пришедший позже, не затирает свежий список', async () => {
    const stale = deferred<unknown>();
    const fresh = deferred<unknown>();
    m.loadApprovals.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    const store = useApprovalStore();

    const staleLoad = store.loadApprovals({} as never);
    const freshLoad = store.loadApprovals({} as never);

    fresh.resolve({ items: [{ approval_hash: 'fresh' }], totalCount: 1 });
    await freshLoad;
    stale.resolve({ items: [{ approval_hash: 'stale' }], totalCount: 1 });
    await staleLoad;

    expect(store.approvals?.items.map((item) => item.approval_hash)).toEqual(['fresh']);
  });
});
