/**
 * Выключенные председателем приложения (487-42, 01.12.2026): «Выключить» на
 * странице приложения останавливает контейнер сразу, даже если подписка
 * действует. Запись переживает перезапуск оркестратора — наблюдатель не
 * поднимает и не обновляет такое приложение, пока его не включат.
 */
import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { ORCHESTRATOR_DB } from '../database/database.module';
import type { OrchestratorDB } from '../database/database.types';

/** Порт хранилища — для подмены в тестах. */
export interface StoppedAppsPort {
  list(): Promise<string[]>;
  add(packageId: string): Promise<void>;
  remove(packageId: string): Promise<void>;
}

export const STOPPED_APPS = Symbol('Orchestrator.StoppedApps');

@Injectable()
export class StoppedAppsStore implements StoppedAppsPort {
  constructor(@Inject(ORCHESTRATOR_DB) private readonly db: Kysely<OrchestratorDB>) {}

  async list(): Promise<string[]> {
    const rows = await this.db.selectFrom('stopped_apps').select('package_id').execute();
    return rows.map((row) => row.package_id);
  }

  async add(packageId: string): Promise<void> {
    await this.db
      .insertInto('stopped_apps')
      .values({ package_id: packageId })
      .onConflict((oc) => oc.column('package_id').doNothing())
      .execute();
  }

  async remove(packageId: string): Promise<void> {
    await this.db.deleteFrom('stopped_apps').where('package_id', '=', packageId).execute();
  }
}
