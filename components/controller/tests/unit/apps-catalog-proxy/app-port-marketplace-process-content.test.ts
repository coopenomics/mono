/**
 * Содержание процессов «Стола заказов» в отчётах ядра после выноса в
 * приложение каталога (05.12.2026, 487-46): ядро спрашивает описание у
 * приложения; без ответа отчёт показывает общую сводку процесса.
 */
import { processContentRegistry } from '@coopenomics/extension-kit';
import { MARKETPLACE_PROCESS_CONTENT_APP_PORT_NAME } from '@coopenomics/innercoop';
import { Ledger2 } from 'cooptypes';
import {
  AppPortMarketplaceProcessContent,
  MARKETPLACE_CONTENT_PROCESS_TYPES,
  MARKETPLACE_PROCESS_CONTENT_PORT,
} from '~/extensions/apps-catalog-proxy/application/services/app-port-marketplace-process-content';
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';

const SUPPLY = Ledger2.LEDGER2_PROCESS_REGISTRY.find((p) => p.contract === 'marketplace' && p.name === 'SUPPLY')!.type;
const CONTENT = { title: 'Картофель', facts: [{ label: 'Поставщик', value: 'Сидоров' }], links: [] };

describe('содержание процессов Стола заказов через приложение', () => {
  it('happy: ядро зовёт порт marketplace-process-content с хэшем, кооперативом и типом процесса', async () => {
    const catalog = { callAppPort: jest.fn(async () => CONTENT) };
    const content = await new AppPortMarketplaceProcessContent(catalog as any).content('ab', 'voskhod', SUPPLY);
    expect(content).toEqual(CONTENT);
    expect(MARKETPLACE_PROCESS_CONTENT_PORT).toBe(MARKETPLACE_PROCESS_CONTENT_APP_PORT_NAME);
    expect(catalog.callAppPort).toHaveBeenCalledWith('marketplace-process-content', 'content', ['ab', 'voskhod', SUPPLY], undefined, 5000);
  });

  it('side: типы процессов — поставка, возврат, списание, претензия, взнос в участок и материальная помощь', () => {
    expect(MARKETPLACE_CONTENT_PROCESS_TYPES).toContain(SUPPLY);
    expect(MARKETPLACE_CONTENT_PROCESS_TYPES).toHaveLength(6);
  });

  it('side: приложения нет — описание пустое, реестр показывает общую сводку', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('marketplace-process-content'); }) };
    const provider = new AppPortMarketplaceProcessContent(catalog as any);
    expect(await provider.content('ab', 'voskhod', SUPPLY)).toBeNull();

    const fallback = { content: jest.fn(async () => ({ title: '', facts: [{ label: 'Пайщик', value: 'x' }], links: [] })) };
    processContentRegistry.registerFallback(fallback);
    processContentRegistry.register(SUPPLY, provider);
    const described = await processContentRegistry.describe('ab', 'voskhod', SUPPLY);
    expect(described!.facts[0].label).toBe('Пайщик');
  });

  it('break: приложение ответило ошибкой или не описанием — общая сводка, отчёт не падает', async () => {
    const failing = { callAppPort: jest.fn(async () => { throw new Error('таймаут'); }) };
    expect(await new AppPortMarketplaceProcessContent(failing as any).content('ab', 'voskhod', SUPPLY)).toBeNull();
    const garbage = { callAppPort: jest.fn(async () => ({ title: 'x' })) };
    expect(await new AppPortMarketplaceProcessContent(garbage as any).content('ab', 'voskhod', SUPPLY)).toBeNull();
  });
});
