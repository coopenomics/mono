/**
 * Ключи каталога выпускает только издатель (07.12.2026, находка Я16 аудита
 * каталога): прежде операции ключей закрывала одна проверка входа, и пайщик,
 * исключённый из кооператива, продолжал выпускать ключи на свои пакеты.
 * Право `Publisher:manage` есть у каждого принятого пайщика допущенного
 * кооператива (developer-rights.ts) — издатели работают как прежде.
 */
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { RIGHT_METADATA_KEY, RightsGuard } from '@coopenomics/extension-kit';
import { AppsCatalogProxyResolver } from '~/extensions/apps-catalog-proxy/application/resolvers/apps-catalog-proxy.resolver';

const KEY_OPERATIONS = ['myPublisherPackages', 'myPublisherTokens', 'issueMyPublisherToken', 'revokeMyPublisherToken'] as const;

describe('операции ключей издателя — под правом Publisher (находка Я16)', () => {
  it.each(KEY_OPERATIONS)('[apps.publisher-keys.rights.break.01] %s требует Publisher:manage под RightsGuard', (operation) => {
    const handler = (AppsCatalogProxyResolver.prototype as unknown as Record<string, unknown>)[operation];
    expect(Reflect.getMetadata(RIGHT_METADATA_KEY, handler as object)).toMatchObject({ resource: 'Publisher', action: 'manage' });
    expect(Reflect.getMetadata(GUARDS_METADATA, handler as object)).toContain(RightsGuard);
  });
});
