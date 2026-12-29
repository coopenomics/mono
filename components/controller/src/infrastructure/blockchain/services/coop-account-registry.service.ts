import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { SovietContract } from 'cooptypes';
import { config } from '~/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';

/**
 * Реестр аккаунтов, принадлежащих текущему кооперативу.
 *
 * Используется для фильтрации нативных дельт `permission`: узел индексирует
 * историю ключей только своих аккаунтов (сам кооператив, учётные записи `users`,
 * участники `soviet::participants`, члены совета `soviet::boards`).
 *
 * Держит кэш `Set<string>` в памяти, чтобы не обращаться к базе на каждую дельту
 * чужого аккаунта сети. При промахе дополнительно сверяет `users` и `blockchain_deltas`
 * (защита от гонки при создании пользователя до прихода дельты).
 */
@Injectable()
export class CoopAccountRegistryService implements OnModuleInit {
  private readonly accounts = new Set<string>();
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(
    @Inject(KYSELY) private readonly db: Database,
    private readonly logger: WinstonLoggerService
  ) {
    this.logger.setContext(CoopAccountRegistryService.name);
    if (config.coopname) this.accounts.add(config.coopname);
  }

  async onModuleInit(): Promise<void> {
    await this.ensureLoaded();
  }

  /** Гарантирует начальную загрузку множества аккаунтов кооператива из базы. */
  async ensureLoaded(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = this.loadFromDatabase().finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  private async loadFromDatabase(): Promise<void> {
    try {
      if (config.coopname) this.accounts.add(config.coopname);

      const [userRows, participantRows, boardRows] = await Promise.all([
        this.db.selectFrom('users').select('username').execute(),
        this.db
          .selectFrom('blockchain_deltas')
          .select('primary_key')
          .distinct()
          .where('code', '=', SovietContract.contractName.production)
          .where('table', '=', SovietContract.Tables.Participants.tableName)
          .where('scope', '=', config.coopname)
          .execute(),
        this.db
          .selectFrom('blockchain_deltas')
          .select('value')
          .where('code', '=', SovietContract.contractName.production)
          .where('table', '=', SovietContract.Tables.Boards.tableName)
          .where('scope', '=', config.coopname)
          .where('present', '=', true)
          .execute(),
      ]);

      for (const row of userRows) {
        if (row.username) this.accounts.add(row.username);
      }
      for (const row of participantRows) {
        if (row.primary_key) this.accounts.add(row.primary_key);
      }
      for (const row of boardRows) {
        for (const username of extractBoardMembers(row.value)) {
          this.accounts.add(username);
        }
      }

      this.initialized = true;
      this.logger.log(`Реестр аккаунтов кооператива инициализирован: ${this.accounts.size} аккаунт(ов)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Не удалось предварительно загрузить реестр аккаунтов кооператива: ${message}`);
    }
  }

  /** Регистрирует аккаунт кооператива в кэше памяти. */
  registerAccount(username: string): void {
    if (username) this.accounts.add(username);
  }

  /** Проверяет принадлежность аккаунта текущему кооперативу (с допроверкой БД при промахе). */
  async isCoopAccount(username: string): Promise<boolean> {
    if (!username) return false;
    await this.ensureLoaded();
    if (this.accounts.has(username)) return true;

    // Допроверка БД: защита от гонки, когда запись создана в users или
    // дельтах после инициализации кэша либо в соседнем процессе.
    const userRow = await this.db
      .selectFrom('users')
      .select('username')
      .where('username', '=', username)
      .limit(1)
      .executeTakeFirst();
    if (userRow) {
      this.accounts.add(username);
      return true;
    }

    const participantRow = await this.db
      .selectFrom('blockchain_deltas')
      .select('primary_key')
      .where('code', '=', SovietContract.contractName.production)
      .where('table', '=', SovietContract.Tables.Participants.tableName)
      .where('scope', '=', config.coopname)
      .where('primary_key', '=', username)
      .limit(1)
      .executeTakeFirst();
    if (participantRow) {
      this.accounts.add(username);
      return true;
    }

    return false;
  }

  /** Возвращает все известные аккаунты кооператива (для начального rpc_seed). */
  async getAllAccounts(): Promise<string[]> {
    await this.ensureLoaded();
    return [...this.accounts];
  }
}

/** Извлекает имена аккаунтов членов совета из значения дельты `soviet::boards`. */
export function extractBoardMembers(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const members = (value as { members?: unknown }).members;
  if (!Array.isArray(members)) return [];
  const result: string[] = [];
  for (const item of members) {
    if (item && typeof item === 'object' && typeof (item as { username?: unknown }).username === 'string') {
      const username = (item as { username: string }).username;
      if (username) result.push(username);
    }
  }
  return result;
}
