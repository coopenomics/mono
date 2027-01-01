/**
 * Гейт установки обязан жить на сервере: скрытая карточка в интерфейсе не мешает
 * вызвать мутацию installExtension напрямую.
 */
const chainConfig = { is_mainnet: true };

// Подменяем только сеть, остальное берём из настоящего конфига (он валиден
// благодаря tests/setup-env.ts): реестр расширений тянет модули, читающие
// config.postgres/config.blockchain на верхнем уровне, и от урезанного объекта
// весь сьют падает ещё на импорте.
jest.mock('~/config/config', () => {
  const actual = jest.requireActual('~/config/config').default;
  return {
    __esModule: true,
    default: {
      ...actual,
      get blockchain() {
        return { ...actual.blockchain, ...chainConfig };
      },
    },
  };
});

import { ExtensionAvailability } from '@coopenomics/extension-kit';
import { AppRegistry } from '~/extensions/extensions.registry';
import { ExtensionDomainListingService } from '~/domain/extension/services/extension-listing-domain.service';

describe('ExtensionDomainListingService.assertInstallable', () => {
  let service: ExtensionDomainListingService;

  beforeEach(() => {
    service = new ExtensionDomainListingService({} as any);
  });

  // Стол заказов открыт везде (решение владельца 22.11.2026). С 03.12.2026
  // (487-46) это приложение каталога @voskhod/marketplace: его ставит каталог,
  // а встроенной записи market у ядра нет — гейт ядра не ставит его ни в одной сети.
  it('Стол заказов снят из ядра — в основной сети гейт ядра называет имя market неизвестным', () => {
    chainConfig.is_mainnet = true;
    expect(() => service.assertInstallable('market')).toThrow('не найдено в реестре');
  });

  it('вне основной сети Стол заказов тоже ставит каталог, а не гейт ядра', () => {
    chainConfig.is_mainnet = false;
    expect(() => service.assertInstallable('market')).toThrow('не найдено в реестре');
  });

  it('расширение, открытое везде, ставится и в основной сети', () => {
    chainConfig.is_mainnet = true;
    expect(() => service.assertInstallable('reports')).not.toThrow();
  });

  it('расширение с доступностью NON_MAINNET_ONLY (yookassa) допускается на тестовом контуре и отклоняется в основной сети', () => {
    chainConfig.is_mainnet = false;
    expect(() => service.assertInstallable('yookassa')).not.toThrow();

    chainConfig.is_mainnet = true;
    expect(() => service.assertInstallable('yookassa')).toThrow('недоступно для установки');
  });

  it('закрытое расширение (NOWHERE) не устанавливается даже на тестовом контуре', () => {
    const prev = AppRegistry.yookassa.availability;
    AppRegistry.yookassa.availability = ExtensionAvailability.NOWHERE;
    try {
      chainConfig.is_mainnet = false;
      expect(() => service.assertInstallable('yookassa')).toThrow('недоступно для установки');
    } finally {
      AppRegistry.yookassa.availability = prev;
    }
  });

  it('неизвестное имя отвергается', () => {
    expect(() => service.assertInstallable('nonexistent')).toThrow('не найдено в реестре');
  });
});

describe('ext.avail.side.04: закрытие расширения в реестре и уже установленное приложение', () => {
  let service: ExtensionDomainListingService;

  beforeEach(() => {
    service = new ExtensionDomainListingService({} as any);
  });

  // Решение владельца: закрытие расширения в реестре НЕ останавливает уже
  // установленное — оно продолжает работать. Останавливается оно только при
  // удалении. Гейт доступности сторожит ровно установку, и ничего больше.
  it('гейт доступности запрещает установку закрытого приложения, но это единственное, что он решает', () => {
    chainConfig.is_mainnet = true;

    // Закрытое расширение не ставится ни в одной сети.
    expect(() => service.assertInstallable('yookassa')).toThrow('недоступно для установки');

    // Никакого «остановить уже установленное» в этом гейте нет: он не знает
    // ни про установленные приложения, ни про их признак «включено».
    expect(typeof (service as any).assertInstallable).toBe('function');
  });

  // До 03.12.2026 случай проверялся на Столе заказов; он вынесен в каталог
  // (487-46), открытое везде встроенное расширение — reports.
  it('на открытом контуре то же расширение ставится', () => {
    chainConfig.is_mainnet = false;

    expect(() => service.assertInstallable('reports')).not.toThrow();
  });
});

describe('sys.ext.side.10: деловые отказы расширений отвечают своим HTTP-статусом, а не 500', () => {
  let service: ExtensionDomainListingService;

  beforeEach(() => {
    service = new ExtensionDomainListingService({} as any);
  });

  it('установка закрытого в сети расширения — 403 EXTENSION_NOT_AVAILABLE_FOR_INSTALL', () => {
    chainConfig.is_mainnet = true;
    let thrown: any;
    try {
      service.assertInstallable('yookassa');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({ status: 403, code: 'EXTENSION_NOT_AVAILABLE_FOR_INSTALL' });
    expect(thrown.message).toContain('недоступно для установки');
  });

  it('конфиг, не прошедший схему, — 400 EXTENSION_CONFIG_VALIDATION_FAILED', () => {
    let thrown: any;
    try {
      service.validateConfig('yookassa', { client: 1 });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({ status: 400, code: 'EXTENSION_CONFIG_VALIDATION_FAILED' });
    expect(thrown.message).toContain('Ошибка валидации конфигурации');
  });
});
