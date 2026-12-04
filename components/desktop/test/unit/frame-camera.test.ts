/**
 * Камера для приложения каталога (04.12.2026, 487-46). Изолированной рамке
 * (sandbox без allow-same-origin) браузер камеру не даёт ни с каким `allow`:
 * происхождение рамки непрозрачное. Камеру открывает стол в своём окне по
 * команде моста `scan` и праву рамки `device.camera`, рамка получает только код.
 */
import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_MARK, SCAN_DEFAULT_FORMATS, parseBridgeRequest } from 'src/widgets/IsolatedAppFrame/model/bridge';
import { CAMERA_FRAME_CAPABILITY, frameCameraAllowed } from 'src/widgets/IsolatedAppFrame/model/frame-capabilities';
import { createCodeDetector, firstCode, openRearCamera, stopCamera, type CodeDetector } from 'src/shared/lib/barcode-camera';

const scan = (params: unknown) => parseBridgeRequest({ coopBridge: BRIDGE_MARK, id: 7, method: 'scan', params });

describe('apps.frame-camera — команда моста scan', () => {
  it('happy: [apps.frame-camera.happy.02] виды кодов и подсказка приложения доходят до окна камеры; право device.camera открывает камеру', () => {
    expect(scan({ formats: ['ean_13', 'code_128', 'qr_code'], hint: '  Наведите камеру на штрих-код имущества ' })).toEqual({
      id: 7,
      method: 'scan',
      params: { formats: ['ean_13', 'code_128', 'qr_code'], hint: 'Наведите камеру на штрих-код имущества' },
    });
    expect(frameCameraAllowed([CAMERA_FRAME_CAPABILITY])).toBe(true);
    expect(frameCameraAllowed(['maps.yandex', 'device.camera'])).toBe(true);
  });

  it('side: [apps.frame-camera.side.02] без видов — QR, повторы видов схлопываются, подсказка необязательна', () => {
    expect(scan({})).toMatchObject({ params: { formats: [...SCAN_DEFAULT_FORMATS], hint: null } });
    expect(scan(undefined)).toMatchObject({ params: { formats: ['qr_code'], hint: null } });
    expect(scan({ formats: ['ean_8', 'ean_8'], hint: null })).toMatchObject({ params: { formats: ['ean_8'], hint: null } });
  });

  it('break: [apps.frame-camera.break.02] чужой вид кода, пустой список, подсказка в две строки или длиннее фразы — отказ; без права камера закрыта', () => {
    for (const params of [
      { formats: [] },
      { formats: 'qr_code' },
      { formats: ['qr_code', 'face'] },
      { formats: [1] },
      { hint: 'строка\nвторая' },
      { hint: 'я'.repeat(121) },
      { hint: '   ' },
      { hint: 5 },
    ]) {
      expect(scan(params)).toEqual({ refusal: 'badRequest', id: 7 });
    }
    for (const capabilities of [[], ['maps.yandex'], ['camera'], ['device.Camera']]) expect(frameCameraAllowed(capabilities)).toBe(false);
  });
});

/** Распознаватель-заглушка: отвечает кодами кадра по очереди. */
function detectorOf(...frames: Array<Array<{ rawValue?: string }> | Error>): CodeDetector {
  const queue = [...frames];
  return {
    detect: vi.fn(async () => {
      const next = queue.shift() ?? [];
      if (next instanceof Error) throw next;
      return next;
    }),
  };
}

const FRAME = {} as CanvasImageSource;

describe('apps.frame-camera — камера и распознавание стола', () => {
  it('happy: [apps.frame-camera.happy.03] распознаватель браузера создаётся с видами кодов; первый код кадра — без пробелов', async () => {
    const ctor = vi.fn(function (this: unknown, options: { formats: string[] }) {
      return { options, detect: async () => [] };
    });
    const detector = createCodeDetector(['ean_13', 'qr_code'], { BarcodeDetector: ctor });
    expect(detector).not.toBeNull();
    expect(ctor).toHaveBeenCalledWith({ formats: ['ean_13', 'qr_code'] });
    await expect(firstCode(detectorOf([{ rawValue: '' }, { rawValue: ' 4601234567890 ' }]), FRAME)).resolves.toBe('4601234567890');
  });

  it('side: [apps.frame-camera.side.03] кода в кадре нет или кадр не готов — цикл продолжается без ошибки', async () => {
    await expect(firstCode(detectorOf([]), FRAME)).resolves.toBeNull();
    await expect(firstCode(detectorOf([{ rawValue: '   ' }, {}]), FRAME)).resolves.toBeNull();
    await expect(firstCode(detectorOf(new Error('frame not ready')), FRAME)).resolves.toBeNull();
  });

  it('break: [apps.frame-camera.break.03] браузер без распознавания или камеры — отказ; камера гаснет целиком', async () => {
    expect(createCodeDetector(['qr_code'], {})).toBeNull();
    expect(createCodeDetector(['qr_code'], undefined)).toBeNull();
    const rejecting = function () {
      throw new TypeError('unsupported format');
    };
    expect(createCodeDetector(['aztec'], { BarcodeDetector: rejecting })).toBeNull();
    await expect(openRearCamera(undefined)).rejects.toThrow();
    const denied = { getUserMedia: vi.fn(async () => Promise.reject(new DOMException('denied', 'NotAllowedError'))) };
    await expect(openRearCamera(denied as unknown as MediaDevices)).rejects.toThrow('denied');
    expect(denied.getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } });
    const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
    stopCamera({ getTracks: () => tracks } as unknown as MediaStream);
    stopCamera(null);
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });
});
