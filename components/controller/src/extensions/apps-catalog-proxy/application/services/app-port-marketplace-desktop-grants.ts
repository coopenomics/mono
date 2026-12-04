/**
 * Права страниц стола «Стола заказов» после выноса в приложение каталога
 * (03.12.2026, 487-46, решение владельца: хуки ядра — обратным вызовом
 * приложения).
 *
 * Права стола расширения зависят от пайщика: поставщик ли он, председатель ли
 * участка, подписал ли оферту. Статично в манифесте их не объявить, поэтому
 * ядро спрашивает приложение при сборке стола тем же контекстом, который
 * получал поставщик прав в монолите.
 *
 * Приложение не подключено или не ответило — ядро отдаёт последний ответ
 * приложения этому пайщику (04.12.2026, слово владельца): на время обновления
 * контейнер приложения пересоздаётся, под нагрузкой ответ опаздывает, и
 * пустые права закрывали весь стол — он пропадал и возвращался следующим
 * проходом. Права меняет только ответ приложения. Ответа ещё не было — прав
 * нет: страницы стола закрыты, стол остальных приложений собирается как обычно.
 */
import { Logger } from '@nestjs/common';
import {
  MARKETPLACE_DESKTOP_GRANTS_APP_PORT_NAME,
  type IDesktopGrantsHook,
  type InnerDesktopGrantsContext,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { MARKETPLACE_EXTENSION_ROW } from './marketplace.remote';

/** Предел ожидания ответа: сбор стола не ждёт приложение дольше. */
const GRANTS_TIMEOUT_MS = 3000;

/** Сколько пайщиков ядро помнит: память ограничена, вытесняется давний ответ. */
const LAST_ANSWERS_LIMIT = 10_000;

export class AppPortMarketplaceDesktopGrants implements IDesktopGrantsHook {
  readonly extensionName = MARKETPLACE_EXTENSION_ROW;
  private readonly logger = new Logger(AppPortMarketplaceDesktopGrants.name);
  /** Последний ответ приложения по пайщику: `кооператив/имя` → права. */
  private readonly lastAnswers = new Map<string, string[]>();

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async resolveGrants(ctx: InnerDesktopGrantsContext): Promise<string[]> {
    try {
      const granted = await this.catalog.callAppPort<unknown>(
        MARKETPLACE_DESKTOP_GRANTS_APP_PORT_NAME,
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
        this.logger.warn(`Права стола «Стола заказов» не получены от приложения: ${(error as Error).message}`);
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
