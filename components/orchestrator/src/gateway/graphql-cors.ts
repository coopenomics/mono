/**
 * CORS для GraphQL-шлюза оркестратора.
 *
 * Нужен только GraphiQL-песочнице документации: браузер с сайта документации
 * читает интроспекцию и отправляет запросы на `/v1/graphql` кооператива.
 * Разрешены фиксированные домены документации и localhost для стендов; чужой
 * origin получает отказ. Учётные данные браузера не включены — токен пайщика
 * передаётся заголовком Authorization, как и раньше.
 */
export const DEFAULT_GRAPHQL_CORS_ORIGINS =
  'https://docs.blago.coop,https://docs-preview.blago.coop,https://coopenomics.github.io';

export function parseGraphqlCorsOrigins(raw: string | undefined = process.env.GRAPHQL_CORS_ORIGINS): string[] {
  const source = raw && raw.trim() ? raw : DEFAULT_GRAPHQL_CORS_ORIGINS;
  return source
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isAllowedGraphqlCorsOrigin(origin: string | undefined, allowed: ReadonlyArray<string>): boolean {
  if (!origin) return true; // серверные клиенты и curl без Origin
  return allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
