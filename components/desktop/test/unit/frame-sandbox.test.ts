import { describe, expect, it } from 'vitest';
import { FRAME_SANDBOX, withFramePolicy } from 'src/widgets/IsolatedAppFrame/model/bridge';

/**
 * Изоляция рамки приложения (05.12.2026). Без `allow-forms` браузер запрещал
 * отправку формы до события `submit`: формы приложений не срабатывали
 * («Blocked form submission … the 'allow-forms' permission is not set»,
 * собрание участка не объявлялось).
 */
const flags = FRAME_SANDBOX.split(/\s+/);

describe('изоляция рамки приложения', () => {
  it('happy: [apps.frame.happy.58] рамка выполняет сценарии и отправляет формы — обработчик submit формы приложения срабатывает', () => {
    expect(flags).toEqual(expect.arrayContaining(['allow-scripts', 'allow-forms']));
  });

  it('break: [apps.frame.break.52] своего происхождения, переходов наверх, всплывающих окон и модальных окон браузера у рамки нет', () => {
    for (const denied of ['allow-same-origin', 'allow-top-navigation', 'allow-top-navigation-by-user-activation', 'allow-popups', 'allow-modals']) {
      expect(flags).not.toContain(denied);
    }
  });

  it("side: [apps.frame.side.56] отправку формы по адресу закрывает политика содержимого — form-action 'none'", () => {
    expect(withFramePolicy('<html><head></head><body><form></form></body></html>')).toContain("form-action 'none'");
  });
});
