/**
 * Настройки приложения каталога на странице приложения (487-48): ядро
 * спрашивает порт app-settings адресно у названного пакета; приложения нет
 * или оно выключено — настроек нет, страница приложения обычная.
 *
 * Реестр случаев: test-registry/apps.catalog-access.yaml (apps.access.settings.*)
 */
import { CatalogAppSettingsService } from '~/extensions/apps-catalog-proxy/application/services/catalog-app-settings.service';
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';

const FORM = {
  schema: { type: 'object', properties: { apiKey: { type: 'string', description: { label: 'API-ключ', password: true } } }, required: ['apiKey'] },
  values: { apiKey: '' },
  configured: false,
};

describe('настройки приложения каталога', () => {
  it('happy: форма спрашивается адресно у пакета через порт app-settings', async () => {
    const callAppPort = jest.fn(async () => FORM);
    const service = new CatalogAppSettingsService({ callAppPort } as never);
    expect(await service.form('@voskhod/dadata')).toEqual(FORM);
    expect(callAppPort).toHaveBeenCalledWith('app-settings', 'form', [], '@voskhod/dadata');
  });

  it('happy: сохранение передаёт значения и председателя, ответ — обновлённая форма', async () => {
    const callAppPort = jest.fn(async () => ({ ...FORM, configured: true }));
    const service = new CatalogAppSettingsService({ callAppPort } as never);
    const result = await service.save('@voskhod/dadata', { apiKey: 'k'.repeat(40) }, 'chairman1');
    expect(result.configured).toBe(true);
    expect(callAppPort).toHaveBeenCalledWith('app-settings', 'save', [{ apiKey: 'k'.repeat(40) }, 'chairman1'], '@voskhod/dadata', 25_000);
  });

  it('side: приложение без настроек, не установлено или выключено — настроек нет, без ошибки', async () => {
    const callAppPort = jest.fn(async () => {
      throw new AppPortNotConnectedError('app-settings');
    });
    const service = new CatalogAppSettingsService({ callAppPort } as never);
    expect(await service.form('@voskhod/greetings')).toBeNull();
  });

  it('break: приложение отказало (неверный ключ) — отказ передаётся председателю', async () => {
    const callAppPort = jest.fn(async () => {
      throw new Error('Ключ DaData не похож на ключ: проверьте, что он скопирован целиком');
    });
    const service = new CatalogAppSettingsService({ callAppPort } as never);
    await expect(service.save('@voskhod/dadata', { apiKey: 'short' }, 'chairman1')).rejects.toThrow(/Ключ DaData/);
  });
});
