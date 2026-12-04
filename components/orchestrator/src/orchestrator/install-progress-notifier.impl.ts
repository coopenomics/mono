import type { InstallProgressNotifierPort } from './install-progress';

const REQUEST_TIMEOUT_MS = 5_000;

/**
 * Сигнал ядру о ходе установки: `POST /v1/internal/app-install-progress/:scope/:name`.
 * Вход — межсервисный `server-secret` узла, как у заявок приложений. Ядро
 * перешлёт столу сигнал ленты, стол перечитает витрину: данных в сигнале нет.
 */
export class HttpInstallProgressNotifier implements InstallProgressNotifierPort {
  constructor(
    private readonly coreUrl: string,
    private readonly serverSecret: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async changed(packageId: string): Promise<void> {
    const [scope, name] = packageId.replace(/^@/, '').split('/');
    const res = await this.fetchFn(
      `${this.coreUrl}/v1/internal/app-install-progress/${encodeURIComponent(scope ?? '')}/${encodeURIComponent(name ?? '')}`,
      {
        method: 'POST',
        headers: { 'server-secret': this.serverSecret },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`ядро не приняло сигнал хода установки: HTTP ${res.status}`);
  }
}
