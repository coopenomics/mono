/**
 * Проверка здоровья оркестратора (487-42, слово владельца 01.12.2026): адрес
 * `GET /health` опрашивает проверка контейнера (scripts/healthcheck.mjs) —
 * она же сторож перезапуска при зависании.
 *
 * Отвечает 200, если процесс принимает запросы и база оркестратора отвечает
 * за 3 секунды; иначе 503 с причиной. Секрета узла не требует: адрес виден из
 * сети приложений, но ничего, кроме состояния, не отдаёт.
 */
import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { ORCHESTRATOR_DB } from '../database/database.module';

/** Предел ожидания базы: дольше — оркестратор считается нездоровым. */
export const HEALTH_DB_TIMEOUT_MS = 3000;

@Controller('health')
export class HealthController {
  constructor(@Inject(ORCHESTRATOR_DB) private readonly db: Kysely<unknown>) {}

  @Get()
  async check(): Promise<{ status: 'ok' }> {
    try {
      await Promise.race([
        sql`select 1`.execute(this.db),
        new Promise((_, reject) =>
          // timeout: предел ожидания базы в проверке здоровья
          setTimeout(() => reject(new Error(`база не ответила за ${HEALTH_DB_TIMEOUT_MS} мс`)), HEALTH_DB_TIMEOUT_MS).unref(),
        ),
      ]);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new HttpException({ status: 'unhealthy', reason }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { status: 'ok' };
  }
}
