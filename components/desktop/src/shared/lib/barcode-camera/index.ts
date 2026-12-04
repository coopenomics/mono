/**
 * Камера и распознавание кода средствами браузера: задняя камера устройства и
 * `BarcodeDetector` (QR и штрих-коды). Отдельной библиотеки распознавания нет
 * намеренно — браузер устройства это умеет, а лишние сотни килобайт в стол
 * пайщика не тянутся. Где `BarcodeDetector` нет, остаётся ручной ввод кода.
 *
 * Общее место для считывателя удостоверений и окна камеры для приложений
 * каталога (команда моста `scan`, 04.12.2026).
 */

/** Распознанный код кадра. */
export interface DetectedCode {
  rawValue?: string;
}

/** `BarcodeDetector` браузера: в lib.dom его типа нет. */
export interface CodeDetector {
  detect(source: CanvasImageSource): Promise<DetectedCode[]>;
}

type DetectorCtor = new (options: { formats: string[] }) => CodeDetector;

/** Распознаватель кодов заданных видов; `null` — браузер не умеет распознавать коды. */
export function createCodeDetector(formats: readonly string[], scope: unknown = typeof window === 'undefined' ? undefined : window): CodeDetector | null {
  const ctor = (scope as { BarcodeDetector?: DetectorCtor } | undefined)?.BarcodeDetector;
  if (!ctor) return null;
  try {
    return new ctor({ formats: [...formats] });
  } catch {
    // Вид кода, который браузер не знает, — распознавателя нет, как и без API.
    return null;
  }
}

/** Задняя камера устройства: ею наводят на код. Отказ браузера — исключение. */
export function openRearCamera(media: MediaDevices | undefined = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices): Promise<MediaStream> {
  if (!media?.getUserMedia) return Promise.reject(new Error('camera unavailable'));
  return media.getUserMedia({ video: { facingMode: 'environment' } });
}

/** Погасить камеру: индикатор камеры устройства выключается. */
export function stopCamera(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Первый код кадра без пробелов по краям; `null` — кода нет или кадр не готов
 * (распознаватель отказал на кадре — цикл продолжается).
 */
export async function firstCode(detector: CodeDetector, source: CanvasImageSource): Promise<string | null> {
  try {
    const codes = await detector.detect(source);
    const value = codes.find((code) => typeof code.rawValue === 'string' && code.rawValue.trim().length > 0)?.rawValue;
    return value ? value.trim() : null;
  } catch {
    return null;
  }
}
