/**
 * Поиск организации по ИНН у приложения каталога (01.12.2026): анкета
 * вступления ядра спрашивает приложение-поставщика порта `organization-lookup`
 * («Анкета по ИНН» для России) через посредника оркестратора.
 *
 * Поставщика нет или он выключен — стран нет, сведений нет: анкета
 * заполняется вручную, как без поставщика. Сбой поставщика реестр ядра
 * пишет в журнал и тоже отвечает пусто.
 */
import {
  ORGANIZATION_LOOKUP_APP_PORT_NAME,
  type IOrganizationLookupAppPort,
  type InnerEntrepreneurLookupRecord,
  type InnerOrganizationLookupRecord,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export class AppPortOrganizationLookup implements IOrganizationLookupAppPort {
  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async countries(): Promise<string[]> {
    const countries = await this.ask<string[]>('countries', []);
    return Array.isArray(countries) ? countries : [];
  }

  findByInn(country: string, inn: string): Promise<InnerOrganizationLookupRecord | null> {
    return this.ask('findByInn', [country, inn]);
  }

  findEntrepreneurByInn(country: string, inn: string): Promise<InnerEntrepreneurLookupRecord | null> {
    return this.ask('findEntrepreneurByInn', [country, inn]);
  }

  private async ask<T>(method: string, args: unknown[]): Promise<T | null> {
    try {
      return await this.catalog.callAppPort<T>(ORGANIZATION_LOOKUP_APP_PORT_NAME, method, args);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return null;
      throw error;
    }
  }
}
