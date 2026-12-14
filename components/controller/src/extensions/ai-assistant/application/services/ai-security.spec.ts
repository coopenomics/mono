// i18n-ignore-file: unit-тесты безопасности ИИ-помощника
import { assertSafeExternalUrl } from './ai-url-safety';
import { AiOutputFormatterService, stripPiiFromToolOutput } from './ai-output-formatter.service';
import { AiSchemaIndexService } from './ai-schema-index.service';

describe('ai-assistant security & data integrity', () => {
  describe('assertSafeExternalUrl (SSRF)', () => {
    it('blocks non-https, loopback, metadata and private IP addresses', async () => {
      await expect(assertSafeExternalUrl('http://foundation-models.api.cloud.ru/v1')).rejects.toThrow();
      await expect(assertSafeExternalUrl('https://127.0.0.1/v1')).rejects.toThrow();
      await expect(assertSafeExternalUrl('https://169.254.169.254/latest/meta-data')).rejects.toThrow();
      await expect(assertSafeExternalUrl('https://10.0.0.5/v1')).rejects.toThrow();
      await expect(assertSafeExternalUrl('https://192.168.1.10/v1')).rejects.toThrow();
      await expect(assertSafeExternalUrl('https://core-ports:8090/v1')).rejects.toThrow();
    });
  });

  describe('stripPiiFromToolOutput', () => {
    it('strips personal data fields while keeping technical fields', () => {
      const input = {
        username: 'ivanov123',
        first_name: 'Иван',
        last_name: 'Иванов',
        middle_name: 'Иванович',
        email: 'ivan@example.ru',
        phone: '+79990000000',
        passport: '1234 567890',
        inn: '770123456789',
        balance: '50000.0000 RUB',
        nested: {
          full_address: 'Москва, ул. Пушкина, 1',
          id: 42,
        },
      };
      const result = stripPiiFromToolOutput(input) as Record<string, any>;
      expect(result.username).toBe('ivanov123');
      expect(result.balance).toBe('50000.0000 RUB');
      expect(result.nested.id).toBe(42);
      expect(result.first_name).toBe('[скрыто]');
      expect(result.last_name).toBe('[скрыто]');
      expect(result.middle_name).toBe('[скрыто]');
      expect(result.email).toBe('[скрыто]');
      expect(result.phone).toBe('[скрыто]');
      expect(result.passport).toBe('[скрыто]');
      expect(result.inn).toBe('[скрыто]');
      expect(result.nested.full_address).toBe('[скрыто]');
    });
  });

  describe('AiOutputFormatterService', () => {
    it('preserves 5-digit numbers in tables and protects inline code during username replacement', async () => {
      const mockAccounts = {
        getDisplayName: jest.fn().mockResolvedValue('Иванов И. И. ($1)'),
      };
      const formatter = new AiOutputFormatterService(mockAccounts as any);
      const raw = [
        '| Пайщик | Сумма |',
        '| --- | --- |',
        '| ivanov123 | 50000 |',
        '',
        'Код `ivanov123` и ссылка https://example.ru/ivanov123 не меняются.',
      ].join('\n');

      const formatted = await formatter.format(raw, { observedUsernames: new Set(['ivanov123']) });
      expect(formatted).toContain('| Иванов И. И. ($1) | 50000 |');
      expect(formatted).toContain('`ivanov123`');
      expect(formatted).toContain('https://example.ru/ivanov123');
    });
  });

  describe('AiSchemaIndexService.validateAst', () => {
    const schemaService = new AiSchemaIndexService({} as any, { setContext: jest.fn(), warn: jest.fn(), log: jest.fn() } as any);

    it('allows _id and _created_at fields', () => {
      const res = schemaService.validateAst('query { getAgenda { _id _created_at title } }', 'query');
      expect(res.ok).toBe(true);
    });

    it('blocks introspection and federation fields', () => {
      expect(schemaService.validateAst('query { __schema { types { name } } }', 'query').ok).toBe(false);
      expect(schemaService.validateAst('query { _service { sdl } }', 'query').ok).toBe(false);
      expect(schemaService.validateAst('query { _entities(representations: []) { __typename } }', 'query').ok).toBe(false);
    });

    it('blocks multiple root mutations in a single propose_mutation', () => {
      const res = schemaService.validateAst('mutation { opOne(id: 1) opTwo(id: 2) }', 'mutation');
      expect(res.ok).toBe(false);
    });

    it('blocks excessive AST nesting depth', () => {
      const deep = 'query { a { b { c { d { e { f { g { h { i { j } } } } } } } } } }';
      expect(schemaService.validateAst(deep, 'query').ok).toBe(false);
    });
  });
});
