/**
 * Права страниц столов «Стола образования» после выноса в приложение каталога
 * (487-44). Права зависят от пайщика (ученик, преподаватель, администратор,
 * владелец), поэтому ядро спрашивает приложение обратным вызовом.
 *
 * При сбое или перезапуске контейнера ядро отдаёт последний ответ по пайщику,
 * чтобы столы не мигали во время обновления (та же схема, что у Стола заказов).
 */
import { Logger } from '@nestjs/common';
import type { IDesktopGrantsHook, InnerDesktopGrantsContext } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { EDUBRIDGE_EXTENSION_ROW } from './marketplace.remote';

export const EDUBRIDGE_DESKTOP_GRANTS_PORT = 'edubridge-desktop-grants';
const GRANTS_TIMEOUT_MS = 3000;
const LAST_ANSWERS_LIMIT = 10_000;

export class AppPortEdubridgeDesktopGrants implements IDesktopGrantsHook {
  readonly extensionName = EDUBRIDGE_EXTENSION_ROW;
  private readonly logger = new Logger(AppPortEdubridgeDesktopGrants.name);
  private readonly lastAnswers = new Map<string, string[]>();

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async resolveGrants(ctx: InnerDesktopGrantsContext): Promise<string[]> {
    try {
      const granted = await this.catalog.callAppPort<unknown>(
        EDUBRIDGE_DESKTOP_GRANTS_PORT,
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
        this.logger.warn(`Права стола «Стола образования» не получены от приложения: ${(error as Error).message}`);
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
