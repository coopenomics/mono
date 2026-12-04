/**
 * Права рамки приложения каталога — Яндекс Карты (04.12.2026, 487-46).
 *
 * Рамка изолирована: сети нет, сценарии только с узла. Право `maps.yandex`
 * из манифеста действующей версии открывает странице рамки домены JS API
 * Яндекс Карт; без права политика прежняя. Права читаются у оркестратора и
 * помнятся минуту; неответ оркестратора права не даёт и не запоминается.
 */
import {
  AppFrameCapabilitiesService,
  CAMERA_FRAME_CAPABILITY,
  YANDEX_MAPS_FRAME_CAPABILITY,
  framePolicy,
} from '~/extensions/apps-catalog-proxy/application/services/app-frame-capabilities.service';
import { AppFrontendFilesController } from '~/extensions/apps-catalog-proxy/application/controllers/app-frontend-files.controller';
import { REMOTE_PORTS } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';

const PACKAGE = '@voskhod/marketplace';

function directive(policy: string, name: string): string[] {
  const found = policy.split('; ').find((part) => part.startsWith(`${name} `));
  return found ? found.split(' ').slice(1) : [];
}

describe('apps.frame-capabilities: права рамки приложения', () => {
  it('happy: [apps.frame.happy.48] право maps.yandex открывает домены JS API Яндекс Карт 2.1', () => {
    const policy = framePolicy([YANDEX_MAPS_FRAME_CAPABILITY]);
    expect(directive(policy, 'script-src')).toEqual(expect.arrayContaining(["'self'", "'unsafe-eval'", 'https://api-maps.yandex.ru', 'https://*.maps.yandex.net', 'https://yastatic.net']));
    expect(directive(policy, 'img-src')).toEqual(expect.arrayContaining(["'self'", 'data:', 'https://*.maps.yandex.net']));
    expect(directive(policy, 'connect-src')).toEqual(expect.arrayContaining(['https://api-maps.yandex.ru', 'https://*.maps.yandex.net']));
    expect(directive(policy, 'style-src')).toEqual(expect.arrayContaining(["'self'", "'unsafe-inline'", 'blob:']));
    expect(directive(policy, 'frame-src')).toEqual(['https://api-maps.yandex.ru']);
    expect(directive(policy, 'default-src')).toEqual(["'none'"]);
    expect(directive(policy, 'form-action')).toEqual(["'none'"]);
  });

  it('side: [apps.frame.side.48] без права — прежняя закрытая политика: сеть закрыта, сценарии только с узла', () => {
    for (const capabilities of [[], ['integration.geocoder'], ['maps.google']]) {
      const policy = framePolicy(capabilities);
      expect(directive(policy, 'script-src')).toEqual(["'self'"]);
      expect(directive(policy, 'connect-src')).toEqual(["'none'"]);
      expect(directive(policy, 'img-src')).toEqual(["'self'", 'data:', 'blob:']);
      expect(policy).not.toContain('yandex');
      expect(policy).not.toContain('frame-src');
    }
  });

  it('happy: права рамки — только порты рамки из манифеста, ответ помнится минуту', async () => {
    const fetchAppRights = jest.fn(async () => ({ version: '0.2.9', ports: ['document', 'maps.yandex', 'integration.geocoder'], chainActions: [] }));
    const service = new AppFrameCapabilitiesService({ fetchAppRights } as any);
    await expect(service.capabilitiesOf(PACKAGE, 1_000)).resolves.toEqual(['maps.yandex']);
    await expect(service.capabilitiesOf(PACKAGE, 30_000)).resolves.toEqual(['maps.yandex']);
    expect(fetchAppRights).toHaveBeenCalledTimes(1);
    await service.capabilitiesOf(PACKAGE, 61_001);
    expect(fetchAppRights).toHaveBeenCalledTimes(2);
  });

  it('break: [apps.frame.break.48] оркестратор не ответил — прав рамки нет, следующий запрос спрашивает снова', async () => {
    const fetchAppRights = jest.fn(async () => null);
    const service = new AppFrameCapabilitiesService({ fetchAppRights } as any);
    await expect(service.capabilitiesOf(PACKAGE, 1_000)).resolves.toEqual([]);
    await service.capabilitiesOf(PACKAGE, 2_000);
    expect(fetchAppRights).toHaveBeenCalledTimes(2);
  });

  describe('страница рамки: политика по правам пакета', () => {
    function controller(capabilities: string[]) {
      const catalog = { fetchFrontendFile: jest.fn(async () => ({ content: Buffer.from('x'), contentType: 'text/html' })) };
      const frameCapabilities = { capabilitiesOf: jest.fn(async () => capabilities) };
      const headers: Record<string, string> = {};
      const res = { setHeader: (name: string, value: string) => { headers[name] = value; } };
      return { ctrl: new AppFrontendFilesController(catalog as any, frameCapabilities as any), headers, res, frameCapabilities };
    }

    it('happy: страница пакета с правом получает политику с доменами карт', async () => {
      const { ctrl, headers, res, frameCapabilities } = controller(['maps.yandex']);
      await ctrl.file('voskhod', 'marketplace', '0.2.9', 'index.html', res as any);
      expect(frameCapabilities.capabilitiesOf).toHaveBeenCalledWith(PACKAGE);
      expect(headers['Content-Security-Policy']).toBe(framePolicy(['maps.yandex']));
    });

    it('side: файл сценария прав не спрашивает — закрытая политика', async () => {
      const { ctrl, headers, res, frameCapabilities } = controller(['maps.yandex']);
      await ctrl.file('voskhod', 'marketplace', '0.2.9', 'assets/index-abc.js', res as any);
      expect(frameCapabilities.capabilitiesOf).not.toHaveBeenCalled();
      expect(headers['Content-Security-Policy']).toBe(framePolicy());
    });
  });

  // ── Камера: право рамки device.camera (04.12.2026) ──────────────────────
  // Изолированной рамке браузер камеру не даёт: камеру открывает стол по
  // команде моста `scan`. Ядро только сообщает право столу в списке фронтов.

  it('happy: [apps.frame-camera.happy.01] право device.camera из манифеста доходит до стола вместе с правом карт', async () => {
    expect(REMOTE_PORTS).toHaveProperty([CAMERA_FRAME_CAPABILITY], []);
    const fetchAppRights = jest.fn(async () => ({ version: '0.2.12', ports: ['document', 'device.camera', 'maps.yandex'], chainActions: [] }));
    const service = new AppFrameCapabilitiesService({ fetchAppRights } as any);
    await expect(service.capabilitiesOf(PACKAGE, 1_000)).resolves.toEqual(['device.camera', 'maps.yandex']);
  });

  it('side: [apps.frame-camera.side.01] право камеры политику страницы рамки не меняет: сеть закрыта, как без прав', () => {
    expect(framePolicy([CAMERA_FRAME_CAPABILITY])).toBe(framePolicy());
    expect(framePolicy([CAMERA_FRAME_CAPABILITY, YANDEX_MAPS_FRAME_CAPABILITY])).toBe(framePolicy([YANDEX_MAPS_FRAME_CAPABILITY]));
  });

  it('break: [apps.frame-camera.break.01] похожие имена — не право камеры: до стола не доходят', async () => {
    const fetchAppRights = jest.fn(async () => ({ version: '0.2.12', ports: ['camera', 'device.Camera', 'device.camera.front', 'device'], chainActions: [] }));
    const service = new AppFrameCapabilitiesService({ fetchAppRights } as any);
    await expect(service.capabilitiesOf(PACKAGE, 1_000)).resolves.toEqual([]);
  });
});
