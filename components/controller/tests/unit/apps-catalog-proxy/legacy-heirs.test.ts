/**
 * Ядро больше не устанавливает наследника снятого расширения само (06.12.2026,
 * задача 12 заключения аудита приложений каталога).
 *
 * До 06.12.2026 узел при запуске расширения «Приложения» подписывался на
 * наследника каждого включённого снятого расширения и принимал его права без
 * председателя (03.12.2026, 487-43). На всех активных узлах наследники
 * установлены; установка снята. Приложение устанавливает и права принимает только
 * председатель.
 */
import 'reflect-metadata';
import { AppsExtensionModule } from '~/extensions/apps-catalog-proxy/apps-extension.module';

describe('установка наследников снята (задача 12)', () => {
  it('[apps.legacy.heirs-removed.break.01] break: в модуле «Приложения» нет службы, которая устанавливает наследников сама', () => {
    const providers = (Reflect.getMetadata('providers', AppsExtensionModule) ?? []) as Array<{ name?: string } | { provide?: unknown }>;
    const names = providers.map((p) => ('name' in p && p.name) || String((p as { provide?: unknown }).provide));
    expect(names).not.toContain('LegacyHeirsService');
  });

  it('[apps.legacy.heirs-removed.happy.01] happy: запуск расширения «Приложения» только поднимает его — без подписок и согласий', async () => {
    const appsExtension = { initialize: jest.fn(async () => undefined) };
    const module = new AppsExtensionModule(appsExtension as any);
    await module.initialize();
    expect(appsExtension.initialize).toHaveBeenCalledTimes(1);
    expect(AppsExtensionModule.length).toBe(1);
  });
});
