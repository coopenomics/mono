/**
 * Права рамки приложения каталога (04.12.2026, 487-46).
 *
 * Право рамки приложение объявляет в манифесте портом из перечня ядра,
 * председатель видит его в согласии при установке. Ядро прикладывает права
 * действующей версии к списку фронтов (`installed-frontends`) и само
 * открывает странице рамки домены службы. Стол по тем же правам передаёт
 * рамке то, что служба требует в браузере, — сегодня ключ Яндекс Карт.
 * Приложение без права ключа не получает.
 */
import { reactive } from 'vue';

/** Право рамки на JS API Яндекс Карт — то же имя, что в перечне ядра. */
export const YANDEX_MAPS_FRAME_CAPABILITY = 'maps.yandex';

/**
 * Право рамки на камеру (04.12.2026): изолированной рамке браузер камеру не
 * даёт, поэтому по команде `scan` камеру открывает стол в своём окне и
 * возвращает рамке распознанный код. Без права стол камеру не открывает.
 */
export const CAMERA_FRAME_CAPABILITY = 'device.camera';

/** Стол открывает камеру для рамки только по праву пакета. */
export function frameCameraAllowed(capabilities: readonly string[]): boolean {
  return capabilities.includes(CAMERA_FRAME_CAPABILITY);
}

/** Карты в ответе `init`: ключ JS API кооператива. */
export interface FrameMapsInit {
  yandex_api_key: string;
}

const byPackage = reactive(new Map<string, string[]>());

/** Права рамки пакета из последнего списка фронтов. */
export function setFrameCapabilities(packageId: string, capabilities: readonly string[]): void {
  byPackage.set(packageId, capabilities.filter((capability) => typeof capability === 'string'));
}

/** Права рамки пакета; пакета нет в списке — прав нет. */
export function frameCapabilitiesOf(packageId: string): string[] {
  return byPackage.get(packageId) ?? [];
}

/** Ключ карт для рамки: только при праве и заданном ключе кооператива. */
export function frameMapsInit(capabilities: readonly string[], yandexApiKey: string | undefined): FrameMapsInit | undefined {
  const key = (yandexApiKey ?? '').trim();
  return capabilities.includes(YANDEX_MAPS_FRAME_CAPABILITY) && key ? { yandex_api_key: key } : undefined;
}
