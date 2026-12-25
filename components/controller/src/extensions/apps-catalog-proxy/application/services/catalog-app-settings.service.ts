/**
 * Настройки приложения каталога на странице приложения (01.12.2026, 487-48).
 *
 * Председатель вводит настройки (ключи внешних сервисов) на странице
 * приложения в каталоге, как у встроенных расширений; отдельной страницы на
 * столе приложения нет. Форму и значения хранит само приложение: ядро
 * спрашивает его служебный порт `app-settings` адресно, у названного пакета,
 * через посредника оркестратора. Секреты ядро не видит — приложение отдаёт
 * признак «задано».
 */
import { Injectable } from '@nestjs/common';
import {
  APP_SETTINGS_APP_PORT_NAME,
  type AppSettingsForm,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

/** Сохранение настроек может перезапускать фоновые службы приложения — ждём до 25 с (оркестратор ждёт 30 с). */
const APP_SETTINGS_SAVE_TIMEOUT_MS = 25_000;

@Injectable()
export class CatalogAppSettingsService {
  constructor(private readonly catalog: AppsCatalogHttpService) {}

  /**
   * Форма настроек пакета. `null` — настроек у приложения нет либо оно не
   * установлено или выключено: стол показывает обычную страницу приложения.
   */
  async form(packageId: string): Promise<AppSettingsForm | null> {
    try {
      return await this.catalog.callAppPort<AppSettingsForm>(APP_SETTINGS_APP_PORT_NAME, 'form', [], packageId);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return null;
      throw error;
    }
  }

  /** Сохранить настройки; приложение отвечает обновлённой формой. */
  async save(packageId: string, values: Record<string, unknown>, username: string): Promise<AppSettingsForm> {
    return this.catalog.callAppPort<AppSettingsForm>(
      APP_SETTINGS_APP_PORT_NAME,
      'save',
      [values, username],
      packageId,
      APP_SETTINGS_SAVE_TIMEOUT_MS,
    );
  }
}
