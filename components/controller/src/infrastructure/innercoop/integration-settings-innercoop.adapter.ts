import { Injectable } from '@nestjs/common';
import type { IIntegrationSettingsPort } from '@coopenomics/innercoop';
import config from '~/config/config';

/**
 * Какие внешние службы разрешены каким расширениям.
 *
 * Список ведётся здесь, в composition root: он и есть то самое место, которому
 * позволено знать обе стороны. Новое расширение, которому нужна служба,
 * добавляется сюда явно — молча получить чужой ключ нельзя.
 */
const ALLOWED_INTEGRATIONS: Readonly<Record<string, readonly string[]>> = {
  // Расширения ядра сняты: ключи получают приложения каталога по имени пакета.
  // Приложения каталога — по имени пакета (02.12.2026, 487-42). Приложение
  // получает настройку портом `integration.<служба>`: оно должно заявить порт,
  // председатель — согласиться, и пакет должен стоять в этом списке.
  '@voskhod/chatcoop': ['matrix', 'openai', 'livekit'],
  '@voskhod/cardcoop': ['cardcoop_client'],
  // «Стол заказов» в контейнере (03.12.2026, 487-46) — геокодер пунктов выдачи, как у расширения.
  '@voskhod/marketplace': ['geocoder'],
  // «Благорост» в контейнере (487-45) — токен GitHub, как у расширения.
  '@voskhod/capital': ['github'],
};

/** Настройки служб контура. Ключи и адреса задаются при развёртывании. */
const INTEGRATION_SETTINGS: Readonly<Record<string, unknown>> = {
  matrix: config.matrix,
  openai: config.openai,
  livekit: config.livekit,
  geocoder: config.geocoder,
  github: config.github,
  cardcoop_client: config.cardcoop_client,
};

/**
 * Реализация `IIntegrationSettingsPort`.
 *
 * Отдаёт настройку только тому расширению, которому эта служба разрешена.
 * Неразрешённая и ненастроенная служба неразличимы снаружи намеренно: в обоих
 * случаях расширение обязано работать без неё, а различие подсказало бы, что
 * ключ существует.
 */
@Injectable()
export class IntegrationSettingsInnercoopAdapter implements IIntegrationSettingsPort {
  get<T = Record<string, any>>(extensionName: string, integration: string): T | null {
    // Имя называет и приложение каталога: собственные свойства объекта
    // (`constructor`, `__proto__`) разрешением не считаются.
    const allowed = Object.prototype.hasOwnProperty.call(ALLOWED_INTEGRATIONS, extensionName) ? ALLOWED_INTEGRATIONS[extensionName] : undefined;
    if (!allowed?.includes(integration)) {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(INTEGRATION_SETTINGS, integration)) return null;
    return (INTEGRATION_SETTINGS[integration] as T) ?? null;
  }
}
