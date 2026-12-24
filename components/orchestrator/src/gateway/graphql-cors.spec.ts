import {
  DEFAULT_GRAPHQL_CORS_ORIGINS,
  isAllowedGraphqlCorsOrigin,
  parseGraphqlCorsOrigins,
} from './graphql-cors';

describe('CORS GraphQL-шлюза для песочницы документации', () => {
  it('разрешает домены документации и localhost, но не чужой origin', () => {
    const origins = parseGraphqlCorsOrigins();
    expect(isAllowedGraphqlCorsOrigin('https://docs.blago.coop', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('https://docs-preview.blago.coop', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('https://coopenomics.github.io', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('http://localhost:8000', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('http://127.0.0.1:5173', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('https://evil.example', origins)).toBe(false);
    expect(isAllowedGraphqlCorsOrigin(undefined, origins)).toBe(true);
    expect(parseGraphqlCorsOrigins('')).toEqual(parseGraphqlCorsOrigins(undefined));
  });

  it('поддерживает переопределение через GRAPHQL_CORS_ORIGINS', () => {
    const origins = parseGraphqlCorsOrigins('https://docs.example.coop, https://sandbox.example.coop');
    expect(origins).toEqual(['https://docs.example.coop', 'https://sandbox.example.coop']);
    expect(isAllowedGraphqlCorsOrigin('https://docs.example.coop', origins)).toBe(true);
    expect(isAllowedGraphqlCorsOrigin('https://docs.blago.coop', origins)).toBe(false);
    expect(DEFAULT_GRAPHQL_CORS_ORIGINS).toContain('https://docs.blago.coop');
  });
});
