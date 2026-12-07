/**
 * Адреса у приложения каталога (C28-106): анкета вступления спрашивает
 * подсказки и проверку адреса у поставщика порта `address-lookup` («Робот
 * реквизитов и адресов» для России) через посредника оркестратора.
 *
 * Поставщика нет или он выключен — стран нет и подсказок нет: анкета
 * принимает адрес свободным текстом. Проверка адреса без поставщика — сбой,
 * а не «адреса нет»: реестр ядра принимает такой адрес без проверки.
 */
import {
  ADDRESS_LOOKUP_APP_PORT_NAME,
  type IAddressLookupAppPort,
  type InnerAddressRecord,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export class AppPortAddressLookup implements IAddressLookupAppPort {
  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async countries(): Promise<string[]> {
    const countries = await this.askOrEmpty<string[]>('countries', []);
    return Array.isArray(countries) ? countries : [];
  }

  async suggestAddress(country: string, query: string): Promise<InnerAddressRecord[]> {
    const found = await this.askOrEmpty<InnerAddressRecord[]>('suggestAddress', [country, query]);
    return Array.isArray(found) ? found : [];
  }

  async verifyAddress(country: string, value: string, id: string): Promise<boolean> {
    return (await this.catalog.callAppPort<boolean>(ADDRESS_LOOKUP_APP_PORT_NAME, 'verifyAddress', [country, value, id])) === true;
  }

  private async askOrEmpty<T>(method: string, args: unknown[]): Promise<T | null> {
    try {
      return await this.catalog.callAppPort<T>(ADDRESS_LOOKUP_APP_PORT_NAME, method, args);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return null;
      throw error;
    }
  }
}
