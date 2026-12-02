/**
 * Учёт портов приложений (01.12.2026): запись делает установка по манифесту
 * версии, снятие приложения запись стирает. Посредник читает её на каждом
 * вызове — таблица маленькая, по строке на установленное приложение.
 */
import { Inject, Injectable } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { ORCHESTRATOR_DB } from '../database/database.module';
import type { OrchestratorDB } from '../database/database.types';

export interface AppPortsRecord {
  packageId: string;
  provides: string[];
  uses: string[];
  /** Адрес приложения в сети приложений узла, например `http://ext-dadata:3011`. */
  baseUrl: string;
  /**
   * Публичные пути приложения (`coopenomics.publicPaths`): запросы из
   * интернета на них узел передаёт контейнеру на `/public/<путь>`.
   */
  publicPaths: string[];
}

/** Порт хранилища — для подмены в тестах. */
export interface AppPortsStorePort {
  save(record: AppPortsRecord): Promise<void>;
  remove(packageId: string): Promise<void>;
  get(packageId: string): Promise<AppPortsRecord | null>;
  /** Приложения, которые дают порт. */
  providersOf(port: string): Promise<AppPortsRecord[]>;
}

export const APP_PORTS_STORE = Symbol('Orchestrator.AppPortsStore');

@Injectable()
export class AppPortsStore implements AppPortsStorePort {
  constructor(@Inject(ORCHESTRATOR_DB) private readonly db: Kysely<OrchestratorDB>) {}

  async save(record: AppPortsRecord): Promise<void> {
    const row = { package_id: record.packageId, provides: record.provides, uses: record.uses, base_url: record.baseUrl, public_paths: record.publicPaths };
    await this.db
      .insertInto('app_ports')
      .values(row)
      .onConflict((oc) => oc.column('package_id').doUpdateSet({ ...row, updated_at: new Date() }))
      .execute();
  }

  async remove(packageId: string): Promise<void> {
    await this.db.deleteFrom('app_ports').where('package_id', '=', packageId).execute();
  }

  async get(packageId: string): Promise<AppPortsRecord | null> {
    const row = await this.db
      .selectFrom('app_ports')
      .select(['package_id', 'provides', 'uses', 'base_url', 'public_paths'])
      .where('package_id', '=', packageId)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async providersOf(port: string): Promise<AppPortsRecord[]> {
    const rows = await this.db
      .selectFrom('app_ports')
      .select(['package_id', 'provides', 'uses', 'base_url', 'public_paths'])
      .where(sql<boolean>`${port} = ANY(provides)`)
      .orderBy('updated_at', 'asc')
      .execute();
    return rows.map(toRecord);
  }
}

function toRecord(row: { package_id: string; provides: string[]; uses: string[]; base_url: string; public_paths: string[] }): AppPortsRecord {
  return { packageId: row.package_id, provides: row.provides ?? [], uses: row.uses ?? [], baseUrl: row.base_url, publicPaths: row.public_paths ?? [] };
}
