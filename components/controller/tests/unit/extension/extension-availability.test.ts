import { ExtensionAvailability, isExtensionAvailable } from '@coopenomics/extension-kit';
import { AppRegistry } from '~/extensions/extensions.registry';

describe('Доступность расширений по сети', () => {
  describe('isExtensionAvailable', () => {
    it('EVERYWHERE открыто и в основной сети, и вне её', () => {
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, false)).toBe(true);
    });

    it('NON_MAINNET_ONLY закрыто в основной сети и открыто на тестовом контуре', () => {
      expect(isExtensionAvailable(ExtensionAvailability.NON_MAINNET_ONLY, true)).toBe(false);
      expect(isExtensionAvailable(ExtensionAvailability.NON_MAINNET_ONLY, false)).toBe(true);
    });

    it('NOWHERE закрыто в любой сети', () => {
      expect(isExtensionAvailable(ExtensionAvailability.NOWHERE, true)).toBe(false);
      expect(isExtensionAvailable(ExtensionAvailability.NOWHERE, false)).toBe(false);
    });

    it('DEVELOPMENT_ONLY открыто только в контуре разработки, в любой сети', () => {
      expect(isExtensionAvailable(ExtensionAvailability.DEVELOPMENT_ONLY, false, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.DEVELOPMENT_ONLY, true, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.DEVELOPMENT_ONLY, false, false)).toBe(false);
      expect(isExtensionAvailable(ExtensionAvailability.DEVELOPMENT_ONLY, true, false)).toBe(false);
    });

    it('без признака разработки DEVELOPMENT_ONLY закрыто — по умолчанию узел считается выпускным', () => {
      expect(isExtensionAvailable(ExtensionAvailability.DEVELOPMENT_ONLY, false)).toBe(false);
    });
  });

  describe('AppRegistry', () => {
    it('у каждой записи реестра указана доступность', () => {
      for (const [name, ext] of Object.entries(AppRegistry)) {
        expect(Object.values(ExtensionAvailability)).toContain(ext.availability);
        expect(typeof name).toBe('string');
      }
    });

    // «Карта кооператора» снята из ядра 03.12.2026 (487-41): приложение каталога
    // @voskhod/cardcoop, его устанавливает председатель из каталога.
    it('Карты кооператора во встроенных расширениях больше нет', () => {
      expect((AppRegistry as Record<string, unknown>).cardcoop).toBeUndefined();
    });

    // «Стол образования» (487-44) вынесен в приложение каталога @voskhod/edubridge:
    // сеть выпуска ведёт каталог, во встроенных расширениях ядра записи нет.
    it('Стола образования во встроенных расширениях больше нет — сеть выпуска решает каталог', () => {
      expect((AppRegistry as Record<string, unknown>).edubridge).toBeUndefined();
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, false)).toBe(true);
    });

    // «Благорост» (487-45) вынесен в приложение каталога @voskhod/capital:
    // сеть выпуска ведёт каталог, во встроенных расширениях ядра записи нет.
    it('Благороста во встроенных расширениях больше нет — сеть выпуска решает каталог', () => {
      expect((AppRegistry as Record<string, unknown>).capital).toBeUndefined();
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, false)).toBe(true);
    });

    // Стол заказов открыт везде (решение владельца 22.11.2026). С 03.12.2026
    // (487-46) это приложение каталога @voskhod/marketplace: его выпуск в
    // основную сеть ведёт каталог, а во встроенных расширениях ядра записи нет.
    it('Стола заказов во встроенных расширениях больше нет — сеть выпуска решает каталог', () => {
      expect((AppRegistry as Record<string, unknown>).market).toBeUndefined();
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, true)).toBe(true);
      expect(isExtensionAvailable(ExtensionAvailability.EVERYWHERE, false)).toBe(true);
    });

    // 29.11.2026, решение владельца: допуск к столу разработчика даёт белый
    // список издателей каталога, а не сеть. Прежде (23.10.2026) стол был
    // DEVELOPMENT_ONLY и на testnet не попадал даже в каталог приложений.
    it('Стол разработчика есть в каталоге в любой сети и сам не устанавливается', () => {
      expect(AppRegistry.developer.availability).toBe(ExtensionAvailability.EVERYWHERE);
      expect(AppRegistry.developer.defaults).toBeUndefined();
      expect(isExtensionAvailable(AppRegistry.developer.availability, false, false)).toBe(true);
      expect(isExtensionAvailable(AppRegistry.developer.availability, true, false)).toBe(true);
    });

  });
});
