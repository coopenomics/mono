/**
 * Права страниц стола «Сберкассы» после выноса робота Сбер-платежей в
 * приложение каталога. Ядро спрашивает приложение обратным вызовом: права
 * зависят от роли пайщика (председатель, кассир, бухгалтер, совет) и от
 * завершённости подключения к банку.
 *
 * Приложение не подключено или не ответило — ядро отдаёт последний ответ
 * приложения этому пайщику; ответа ещё не было — прав нет.
 */
import { Logger } from '@nestjs/common';
import type { IDesktopGrantsHook, InnerDesktopGrantsContext } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const SBERKASSA_DESKTOP_GRANTS_PORT = 'sberkassa-desktop-grants';
const GRANTS_TIMEOUT_MS = 3000;
const LAST_ANSWERS_LIMIT = 10_000;

export class AppPortSberkassaDesktopGrants implements IDesktopGrantsHook {
  readonly extensionName = 'sberkassa';
  private readonly logger = new Logger(AppPortSberkassaDesktopGrants.name);
  private readonly lastAnswers = new Map<string, string[]>();

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async resolveGrants(ctx: InnerDesktopGrantsContext): Promise<string[]> {
    try {
      const granted = await this.catalog.callAppPort<unknown>(
        SBERKASSA_DESKTOP_GRANTS_PORT,
        'resolveGrants',
        [ctx],
        undefined,
        GRANTS_TIMEOUT_MS,
      );
      const grants = Array.isArray(granted) ? granted.filter((g): g is string => typeof g === 'string') : [];
      this.remember(ctx, grants);
      return grants;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Права стола «Сберкассы» не получены от приложения: ${(error as Error).message}`);
      }
      return this.lastAnswers.get(answerKey(ctx)) ?? [];
    }
  }

  private remember(ctx: InnerDesktopGrantsContext, grants: string[]): void {
    const key = answerKey(ctx);
    this.lastAnswers.delete(key);
    this.lastAnswers.set(key, grants);
    if (this.lastAnswers.size > LAST_ANSWERS_LIMIT) {
      const oldest = this.lastAnswers.keys().next().value;
      if (oldest !== undefined) this.lastAnswers.delete(oldest);
    }
  }
}

function answerKey(ctx: InnerDesktopGrantsContext): string {
  return `${ctx.coopname}/${ctx.username ?? ''}`;
}
