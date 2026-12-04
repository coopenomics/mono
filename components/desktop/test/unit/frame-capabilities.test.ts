import { describe, expect, it } from 'vitest';
import {
  YANDEX_MAPS_FRAME_CAPABILITY,
  frameCapabilitiesOf,
  frameMapsInit,
  setFrameCapabilities,
} from 'src/widgets/IsolatedAppFrame/model/frame-capabilities';

/**
 * Ключ Яндекс Карт для рамки приложения (04.12.2026, 487-46). Стол передаёт
 * его в ответе `init` только пакету с правом рамки `maps.yandex` из списка
 * фронтов: приложение без права ключа не получает.
 */
const KEY = '00000000-1111-2222-3333-444444444444';

describe('apps.frame-capabilities — ключ карт в ответе init', () => {
  it('happy: [apps.frame.happy.49] пакет с правом maps.yandex получает ключ кооператива', () => {
    setFrameCapabilities('@voskhod/marketplace', [YANDEX_MAPS_FRAME_CAPABILITY]);
    expect(frameMapsInit(frameCapabilitiesOf('@voskhod/marketplace'), KEY)).toEqual({ yandex_api_key: KEY });
  });

  it('side: [apps.frame.side.49] права обновляются следующим списком фронтов; ключ кооператива не задан — карт нет', () => {
    setFrameCapabilities('@voskhod/marketplace', [YANDEX_MAPS_FRAME_CAPABILITY]);
    setFrameCapabilities('@voskhod/marketplace', []);
    expect(frameMapsInit(frameCapabilitiesOf('@voskhod/marketplace'), KEY)).toBeUndefined();
    for (const key of ['', '   ', undefined]) expect(frameMapsInit([YANDEX_MAPS_FRAME_CAPABILITY], key)).toBeUndefined();
  });

  it('break: [apps.frame.break.49] пакет без права, чужое право или пакета нет в списке — ключа нет', () => {
    setFrameCapabilities('@voskhod/greetings', ['integration.geocoder', 'maps.google']);
    expect(frameMapsInit(frameCapabilitiesOf('@voskhod/greetings'), KEY)).toBeUndefined();
    expect(frameCapabilitiesOf('@evil/unknown')).toEqual([]);
    expect(frameMapsInit(frameCapabilitiesOf('@evil/unknown'), KEY)).toBeUndefined();
  });
});
