/**
 * @fileoverview Ход установки и обновления приложений (04.12.2026): стол
 * показывает, какую версию узел устанавливает и на каком шаге, и чем кончилась
 * неудачная попытка. Каждая перемена — сигнал ядру.
 */
import { InstallProgressService, type InstallProgressNotifierPort } from './install-progress';

const PKG = '@voskhod/marketplace';

class FakeNotifier implements InstallProgressNotifierPort {
  signals: string[] = [];
  error?: Error;
  async changed(packageId: string): Promise<void> {
    this.signals.push(packageId);
    if (this.error) throw this.error;
  }
}

describe('InstallProgressService', () => {
  it('happy: установка ведётся по шагам, после конца хода нет, ядро получает сигнал на каждую перемену', async () => {
    const notifier = new FakeNotifier();
    const progress = new InstallProgressService(notifier);
    const phases: string[] = [];
    await progress.track(PKG, '0.2.11', async () => {
      phases.push(progress.snapshot().installing[0].phase);
      progress.step(PKG, 'start');
      progress.step(PKG, 'health');
      progress.step(PKG, 'frontend');
      const [item] = progress.snapshot().installing;
      phases.push(item.phase);
      expect(item).toEqual(expect.objectContaining({ packageId: PKG, version: '0.2.11' }));
    });
    expect(phases).toEqual(['pull', 'frontend']);
    expect(progress.snapshot()).toEqual({ installing: [], failures: [] });
    // Начало, три шага и конец.
    expect(notifier.signals).toHaveLength(5);
  });

  it('happy: неудачная попытка остаётся с причиной до следующей попытки, новая попытка её стирает', async () => {
    const progress = new InstallProgressService();
    await progress.track(PKG, '0.2.11', async () => {
      progress.failed(PKG, '0.2.11', 'healthcheck');
    });
    expect(progress.snapshot().failures).toEqual([
      expect.objectContaining({ packageId: PKG, version: '0.2.11', reason: 'healthcheck' }),
    ]);
    await progress.track(PKG, '0.2.11', async () => {
      expect(progress.snapshot().failures).toEqual([]);
    });
    expect(progress.snapshot().failures).toEqual([]);
  });

  it('side: «Обновить» — отметка «сверяет» до опроса; опрос не нашёл новой версии — отметка снята', () => {
    const progress = new InstallProgressService();
    progress.queue(PKG);
    expect(progress.snapshot().installing).toEqual([expect.objectContaining({ packageId: PKG, version: null, phase: 'check' })]);
    progress.settle(PKG);
    expect(progress.snapshot().installing).toEqual([]);
  });

  it('side: опрос начал установку — отметка «сверяет» сменяется ходом версии, сверка установку не снимает', async () => {
    const progress = new InstallProgressService();
    progress.queue(PKG);
    await progress.track(PKG, '0.2.11', async () => {
      progress.settle(PKG);
      expect(progress.snapshot().installing).toEqual([expect.objectContaining({ version: '0.2.11', phase: 'pull' })]);
      // Повторное «Обновить» посреди установки ход не сбрасывает.
      progress.queue(PKG);
      expect(progress.snapshot().installing[0].phase).toBe('pull');
    });
  });

  it('side: шаг установки, которую никто не ведёт, хода не заводит', () => {
    const progress = new InstallProgressService();
    progress.step(PKG, 'health');
    expect(progress.snapshot().installing).toEqual([]);
  });

  it('side: приложение снято — ни хода, ни неудачи', async () => {
    const progress = new InstallProgressService();
    progress.failed(PKG, '0.2.11', 'docker-pull');
    progress.queue(PKG);
    progress.forget(PKG);
    expect(progress.snapshot()).toEqual({ installing: [], failures: [] });
  });

  it('break: установка бросила исключение — хода нет, исключение доходит до опроса (он повторит установку)', async () => {
    const progress = new InstallProgressService();
    await expect(
      progress.track(PKG, '0.2.11', async () => {
        throw new Error('каталог недоступен');
      }),
    ).rejects.toThrow('каталог недоступен');
    expect(progress.snapshot().installing).toEqual([]);
  });

  it('break: ядро не приняло сигнал — установка идёт дальше без ошибки', async () => {
    const notifier = new FakeNotifier();
    notifier.error = new Error('ECONNREFUSED');
    const progress = new InstallProgressService(notifier);
    await expect(progress.track(PKG, '0.2.11', async () => 'applied')).resolves.toBe('applied');
  });

  it('break: сверку никто не разобрал (каталог недоступен) — через две минуты отметка снимается', () => {
    const progress = new InstallProgressService();
    progress.queue(PKG);
    const startedAt = Date.parse(progress.snapshot().installing[0].startedAt);
    expect(progress.snapshot(startedAt + 60_000).installing).toHaveLength(1);
    expect(progress.snapshot(startedAt + 2 * 60_000 + 1).installing).toEqual([]);
  });

  it('side: [apps.lifecycle.side.04] неудача хранит текст отказа для оператора рядом с кодом причины', () => {
    const progress = new InstallProgressService();
    progress.failed('@voskhod/greetings', '0.1.16', 'healthcheck', 'timeout после 120 с');
    expect(progress.snapshot().failures).toEqual([
      expect.objectContaining({ packageId: '@voskhod/greetings', reason: 'healthcheck', error: 'timeout после 120 с' }),
    ]);
  });
});

describe('InstallProgressService — метрики установок (находка О10)', () => {
  const failure = (progress: InstallProgressService, reason: Parameters<InstallProgressService['failed']>[2] = 'docker-pull') =>
    progress.track(PKG, '0.2.12', async () => progress.failed(PKG, '0.2.12', reason, 'pull denied'));

  it('[apps.install.metrics.happy.01] успешная установка считается, серии неудач нет', async () => {
    const progress = new InstallProgressService();
    await progress.track(PKG, '0.2.11', async () => undefined);
    const text = progress.metrics('voskhod');
    expect(text).toContain('orchestrator_install_success_total{coopname="voskhod",package="@voskhod/marketplace"} 1');
    expect(text).not.toContain('orchestrator_install_failing_since_seconds{');
  });

  it('[apps.install.metrics.side.01] серия неудач держится между попытками и сбрасывается успехом', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const progress = new InstallProgressService();
    await failure(progress);
    now.mockReturnValue(1_700_000_900_000);
    await failure(progress);
    let text = progress.metrics('voskhod');
    expect(text).toContain(
      'orchestrator_install_failing_since_seconds{coopname="voskhod",package="@voskhod/marketplace",version="0.2.12",reason="docker-pull"} 1700000000',
    );
    expect(text).toContain('orchestrator_install_failing_attempts{coopname="voskhod",package="@voskhod/marketplace"} 2');
    expect(text).toContain('orchestrator_install_failures_total{coopname="voskhod",package="@voskhod/marketplace",reason="docker-pull"} 2');
    expect(text).not.toContain('pull denied');
    await progress.track(PKG, '0.2.12', async () => undefined);
    text = progress.metrics('voskhod');
    expect(text).not.toContain('orchestrator_install_failing_since_seconds{');
    now.mockRestore();
  });

  it('[apps.install.metrics.side.02] ожидание согласия председателя тревогой не считается; снятие пакета серию убирает', async () => {
    const progress = new InstallProgressService();
    await failure(progress, 'consent-required');
    expect(progress.metrics('voskhod')).not.toContain('orchestrator_install_failing_since_seconds{');
    await failure(progress);
    progress.forget(PKG);
    expect(progress.metrics('voskhod')).not.toContain('orchestrator_install_failing_since_seconds{');
  });

  it('[apps.install.metrics.break.01] установка упала исключением без причины — серия с причиной error; метки экранируются', async () => {
    const progress = new InstallProgressService();
    await expect(progress.track(PKG, '0.2.13', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(progress.metrics('vos"khod')).toContain(
      'orchestrator_install_failing_since_seconds{coopname="vos\\"khod",package="@voskhod/marketplace",version="0.2.13",reason="error"}',
    );
  });
});

