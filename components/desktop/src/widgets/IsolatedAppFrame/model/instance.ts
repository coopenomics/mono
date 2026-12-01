/** Счётчик экземпляров рамки приложения на странице: имена кнопок шапки уникальны для экземпляра. */
let frames = 0;

export function nextFrameInstance(): number {
  frames += 1;
  return frames;
}
