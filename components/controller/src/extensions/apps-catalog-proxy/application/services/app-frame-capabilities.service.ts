/**
 * Права рамки приложения каталога (04.12.2026, 487-46, слово владельца —
 * вариант 1).
 *
 * Рамка приложения изолирована: сети у неё нет, сценарии — только с узла
 * (`FRAME_POLICY`). Карте этого мало: JS API Яндекс Карт загружает сценарии,
 * тайлы и стили со своих доменов и требует ключ браузера. Право рамки
 * приложение объявляет в манифесте портом из перечня ядра (`maps.yandex`,
 * `REMOTE_PORTS`), председатель видит его в согласии при установке. Ядро
 * читает права действующей версии у оркестратора и по ним:
 *  - расширяет политику страницы рамки на домены службы;
 *  - сообщает праву столу в списке фронтов (`installed-frontends`), стол
 *    передаёт рамке ключ кооператива командой `init`.
 * Приложение без права карту не получает: ни сети к Яндексу, ни ключа.
 */
import { Injectable } from '@nestjs/common';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppDevSessionService } from './app-dev-session.service';

/** Право рамки на JS API Яндекс Карт 2.1. */
export const YANDEX_MAPS_FRAME_CAPABILITY = 'maps.yandex';

/**
 * Право рамки подписывать свои документы без окна стола (04.12.2026):
 * политику страницы не меняет, проверка — `AppSilentSignService`.
 */
export const SILENT_SIGN_FRAME_CAPABILITY = 'documents.sign';

/**
 * Право рамки на камеру (04.12.2026): стол открывает камеру в своём окне по
 * команде моста `scan` и передаёт рамке распознанный код. Политику страницы
 * не меняет: рамка камеру сама не открывает.
 */
export const CAMERA_FRAME_CAPABILITY = 'device.camera';

/** Порты из манифеста, которые дают право рамке, а не бэкенду приложения. */
export const FRAME_CAPABILITY_PORTS: readonly string[] = [YANDEX_MAPS_FRAME_CAPABILITY, SILENT_SIGN_FRAME_CAPABILITY, CAMERA_FRAME_CAPABILITY];

/**
 * Домены JS API Яндекс Карт 2.1 — по разделу «Подключение API при
 * использовании CSP» документации Яндекса (бесплатная версия). `'unsafe-eval'`
 * Яндекс требует для шаблонов карты, `blob:` в стилях — для таблиц стилей API.
 */
const YANDEX_MAPS_SOURCES = {
  script: ["'unsafe-eval'", 'https://api-maps.yandex.ru', 'https://*.api-maps.yandex.ru', 'https://suggest-maps.yandex.ru', 'https://*.maps.yandex.net', 'https://yandex.ru', 'https://yastatic.net'],
  style: ['blob:'],
  img: ['https://*.maps.yandex.net', 'https://api-maps.yandex.ru', 'https://*.api-maps.yandex.ru', 'https://yandex.ru', 'https://yastatic.net'],
  connect: ['https://api-maps.yandex.ru', 'https://*.api-maps.yandex.ru', 'https://suggest-maps.yandex.ru', 'https://*.maps.yandex.net', 'https://yandex.ru', 'https://*.taxi.yandex.net'],
  frame: ['https://api-maps.yandex.ru'],
} as const;

/**
 * Политика содержимого страницы приложения в рамке. Без прав рамки —
 * сценарии, стили, картинки и шрифты только с узла, сеть (`fetch`, WebSocket)
 * закрыта целиком: запросы к бэкенду приложение делает командой моста стола.
 * `'self'` в изолированной рамке (непрозрачное происхождение) по CSP3
 * означает происхождение адреса страницы — узел, а не рамку.
 */
export function framePolicy(capabilities: readonly string[] = [], dev?: { connect: readonly string[] }): string {
  const maps = capabilities.includes(YANDEX_MAPS_FRAME_CAPABILITY);
  const extra = (sources: readonly string[]) => (maps ? ` ${sources.join(' ')}` : '');
  // Режим разработки (`app-kit dev`): клиент Vite в рамке держит вебсокет
  // горячей замены модулей и проверяет связь запросом к узлу.
  const connect = [...(dev ? ["'self'", ...dev.connect] : []), ...(maps ? YANDEX_MAPS_SOURCES.connect : [])];
  const directives = [
    "default-src 'none'",
    `script-src 'self'${extra(YANDEX_MAPS_SOURCES.script)}`,
    `style-src 'self' 'unsafe-inline'${extra(YANDEX_MAPS_SOURCES.style)}`,
    `img-src 'self' data: blob:${extra(YANDEX_MAPS_SOURCES.img)}`,
    "font-src 'self' data:",
    connect.length > 0 ? `connect-src ${connect.join(' ')}` : "connect-src 'none'",
    ...(maps ? [`frame-src ${YANDEX_MAPS_SOURCES.frame.join(' ')}`, `child-src ${YANDEX_MAPS_SOURCES.frame.join(' ')}`] : []),
    "form-action 'none'",
    "base-uri 'none'",
  ];
  return directives.join('; ');
}

/** Сколько ядро помнит права пакета: страница рамки грузится часто, права меняет только установка. */
const CAPABILITIES_TTL_MS = 60_000;

@Injectable()
export class AppFrameCapabilitiesService {
  private readonly cache = new Map<string, { capabilities: string[]; at: number }>();

  constructor(
    private readonly catalog: AppsCatalogHttpService,
    // Модульные тесты прав рамки собирают сервис без режима разработки.
    private readonly devSessions?: AppDevSessionService,
  ) {}

  /**
   * Права рамки действующей версии пакета. Оркестратор не ответил — прав нет:
   * рамка остаётся закрытой, остальное приложение работает.
   */
  async capabilitiesOf(packageId: string, now: number = Date.now()): Promise<string[]> {
    // Приложение из исходников: права — из манифеста разработчика, без кэша.
    const dev = this.devSessions?.get(packageId);
    if (dev) return dev.ports.filter((port) => FRAME_CAPABILITY_PORTS.includes(port));
    const cached = this.cache.get(packageId);
    if (cached && now - cached.at < CAPABILITIES_TTL_MS) return cached.capabilities;
    const rights = await this.catalog.fetchAppRights(packageId);
    const capabilities = (rights?.ports ?? []).filter((port) => FRAME_CAPABILITY_PORTS.includes(port));
    // Неответ оркестратора не запоминается: следующая страница спросит снова.
    if (rights) this.cache.set(packageId, { capabilities, at: now });
    return capabilities;
  }
}
