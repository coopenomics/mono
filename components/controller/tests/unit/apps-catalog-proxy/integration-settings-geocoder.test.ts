/**
 * Геокодер «Стола заказов» в контейнере приложения (03.12.2026, 487-46).
 *
 * Расширение в монолите получало настройку геокодера портом настроек внешних
 * служб под именем `marketplace`. Приложение каталога спрашивает её портом
 * `integration.geocoder` под именем пакета; ядро отдаёт настройку только
 * пакету из списка разрешённых служб.
 */
import { IntegrationSettingsInnercoopAdapter } from '~/infrastructure/innercoop/integration-settings-innercoop.adapter';
import { REMOTE_PORTS } from '~/extensions/apps-catalog-proxy/application/services/remote-ports.catalog';
import config from '~/config/config';

describe('геокодер для «Стола заказов» в контейнере', () => {
  const adapter = new IntegrationSettingsInnercoopAdapter();

  it('happy: пакет @voskhod/marketplace получает настройку геокодера', () => {
    expect(adapter.get('@voskhod/marketplace', 'geocoder')).toBe(config.geocoder);
    expect((REMOTE_PORTS as Record<string, readonly string[]>)['integration.geocoder']).toEqual(['get']);
  });

  it('break: чужой пакет и чужая служба геокодер не получают', () => {
    expect(adapter.get('@voskhod/chatcoop', 'geocoder')).toBeNull();
    expect(adapter.get('@voskhod/marketplace', 'matrix')).toBeNull();
    expect(adapter.get('constructor', 'geocoder')).toBeNull();
  });

  it('[apps.integration.legacy-names.break.01] имена снятых расширений ядра ключей служб не получают (находка Я12)', () => {
    expect(adapter.get('marketplace', 'geocoder')).toBeNull();
    expect(adapter.get('chatcoop', 'matrix')).toBeNull();
    expect(adapter.get('cardcoop', 'cardcoop_client')).toBeNull();
    expect(adapter.get('@voskhod/capital', 'github')).not.toBeUndefined();
  });
});
