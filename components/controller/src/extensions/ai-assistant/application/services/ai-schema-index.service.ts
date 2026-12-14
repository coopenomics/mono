import { Inject, Injectable } from '@nestjs/common';
import { GraphQLSchemaHost } from '@nestjs/graphql';
import {
  GraphQLSchema,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isObjectType,
  parse,
  visit,
  type GraphQLField,
  type GraphQLNamedType,
  type GraphQLType,
} from 'graphql';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import appConfig from '~/config/config';

export interface IndexedOperation {
  name: string;
  kind: 'query' | 'mutation';
  domain: string;
  description: string;
  searchText: string;
  councilOnly: boolean;
}

const DOMAIN_RULES: Array<{ domain: string; label: string; patterns: RegExp[]; councilOnly?: boolean }> = [
  {
    domain: 'capital',
    label: 'Благорост (проекты, компоненты, задачи, коммиты, результаты, голосования)',
    patterns: [/^capital/i, /blagorost/i, /благорост/i, /проект/i, /задач/i, /коммит/i, /результат/i],
  },
  {
    domain: 'chairman',
    label: 'Совет и председатель (решения, повестка, одобрения, участники совета)',
    patterns: [/^chairman/i, /^soviet/i, /^agenda/i, /совет/i, /председател/i, /протокол/i, /повестк/i],
    councilOnly: true,
  },
  {
    domain: 'expenses',
    label: 'Расходы и касса (планы расходов, служебные записки, авансы, контрагенты)',
    patterns: [/^expense/i, /расход/i, /аванс/i, /контрагент/i, /касс/i],
  },
  {
    domain: 'reports',
    label: 'Отчётность и реестры (бухгалтерская, налоговая отчётность)',
    patterns: [/^reports/i, /отч[её]т/i, /фнс/i, /баланс/i],
    councilOnly: true,
  },
  {
    domain: 'wallet',
    label: 'Кошелёк и платежи (паевые взносы, возвраты, способы оплаты)',
    patterns: [/wallet/i, /payment/i, /withdraw/i, /deposit/i, /взнос/i, /кошел[её]к/i, /плат[её]ж/i],
  },
  {
    domain: 'documents',
    label: 'Документы и заявления (генерация, подписи, соглашения)',
    patterns: [/^document/i, /agreement/i, /statement/i, /документ/i, /заявлен/i, /соглашен/i],
  },
  {
    domain: 'apps',
    label: 'Каталог приложений и расширения узла',
    patterns: [/^apps/i, /extension/i, /catalog/i, /приложен/i, /расширен/i],
  },
  {
    domain: 'accounts',
    label: 'Пайщики, учётные записи, участки и организация',
    patterns: [/account/i, /participant/i, /member/i, /branch/i, /cooperative/i, /organization/i, /пайщик/i, /участк/i, /кооператив/i],
  },
];

const MAX_RESULT_BYTES = 12_000;

@Injectable()
export class AiSchemaIndexService {
  private index: IndexedOperation[] | null = null;
  private domainLabels = new Map<string, string>();

  constructor(
    private readonly schemaHost: GraphQLSchemaHost,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(AiSchemaIndexService.name);
    for (const r of DOMAIN_RULES) {
      this.domainLabels.set(r.domain, r.label);
    }
    this.domainLabels.set('other', 'Прочие операции системы');
  }

  private getSchema(): GraphQLSchema {
    return this.schemaHost.schema;
  }

  private ensureIndex(): IndexedOperation[] {
    if (this.index) return this.index;

    const schema = this.getSchema();
    const ops: IndexedOperation[] = [];

    const collect = (
      fieldsMap: Record<string, GraphQLField<unknown, unknown>> | undefined,
      kind: 'query' | 'mutation'
    ) => {
      if (!fieldsMap) return;
      for (const [name, field] of Object.entries(fieldsMap)) {
        // Исключаем собственные операции расширения, чтобы агент не вызывал сам себя
        if (name.startsWith('aiAssistant') || name.startsWith('_')) continue;
        const description = (field.description ?? '').trim();
        const combined = `${name} ${description}`;
        let domain = 'other';
        let councilOnly = false;
        for (const rule of DOMAIN_RULES) {
          if (rule.patterns.some((p) => p.test(combined))) {
            domain = rule.domain;
            councilOnly = Boolean(rule.councilOnly);
            break;
          }
        }
        ops.push({
          name,
          kind,
          domain,
          description,
          searchText: `${name} ${description} ${domain}`.toLowerCase(),
          councilOnly,
        });
      }
    };

    collect(schema.getQueryType()?.getFields(), 'query');
    collect(schema.getMutationType()?.getFields(), 'mutation');

    this.index = ops;
    this.logger.log(`AI GraphQL index built: ${ops.length} operations`);
    return ops;
  }

  /**
   * Компактная карта доменов (~200 токенов) для статического системного промпта.
   */
  buildDomainMap(roleGroup: 'chairman' | 'council' | 'participant'): string {
    const ops = this.ensureIndex();
    const isCouncil = roleGroup === 'chairman' || roleGroup === 'council';
    const counts = new Map<string, { q: number; m: number }>();

    for (const op of ops) {
      if (op.councilOnly && !isCouncil) continue;
      const entry = counts.get(op.domain) ?? { q: 0, m: 0 };
      if (op.kind === 'query') entry.q++;
      else entry.m++;
      counts.set(op.domain, entry);
    }

    const lines: string[] = [];
    for (const [domain, c] of counts.entries()) {
      const label = this.domainLabels.get(domain) ?? domain;
      lines.push(`- ${domain}: ${label} (query: ${c.q}, mutation: ${c.m})`);
    }
    return lines.join('\n');
  }

  /**
   * Мета-инструмент 1: быстрый поиск операций по типу, домену и ключевым словам.
   */
  searchOperations(params: {
    kind?: 'query' | 'mutation';
    domain?: string;
    search?: string;
    roleGroup: 'chairman' | 'council' | 'participant';
    limit?: number;
  }): Array<{ name: string; kind: string; domain: string; description: string }> {
    const ops = this.ensureIndex();
    const isCouncil = params.roleGroup === 'chairman' || params.roleGroup === 'council';
    const terms = (params.search ?? '')
      .toLowerCase()
      .split(/\s+/)
      .map((s) => s.replace(/[^a-zа-яё0-9_]/gi, '').trim())
      .filter((s) => s.length >= 2)
      .map((s) => (s.length >= 6 ? s.slice(0, s.length - 2) : s));

    const scored: Array<{ op: IndexedOperation; score: number }> = [];

    for (const op of ops) {
      if (op.councilOnly && !isCouncil) continue;
      if (params.kind && op.kind !== params.kind) continue;
      if (params.domain && op.domain !== params.domain) continue;

      if (terms.length === 0) {
        scored.push({ op, score: 1 });
        continue;
      }

      let score = 0;
      const nameLower = op.name.toLowerCase();
      for (const term of terms) {
        if (nameLower.includes(term)) score += 3;
        else if (op.searchText.includes(term)) score += 1;
      }
      if (score > 0) {
        scored.push({ op, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.op.name.localeCompare(b.op.name));
    const max = Math.min(params.limit ?? 10, 20);
    return scored.slice(0, max).map(({ op }) => ({
      name: op.name,
      kind: op.kind,
      domain: op.domain,
      description: op.description || '(без описания)',
    }));
  }

  /**
   * Мета-инструмент 2: детальная сигнатура выбранных операций (аргументы + типы до глубины 2).
   */
  getOperationDetails(names: string[]): string {
    const schema = this.getSchema();
    const queryFields = schema.getQueryType()?.getFields() ?? {};
    const mutationFields = schema.getMutationType()?.getFields() ?? {};

    const referencedTypes = new Map<string, GraphQLNamedType>();
    const blocks: string[] = [];

    const collectType = (t: GraphQLNamedType, depth: number) => {
      const maxDepth = isInputObjectType(t) ? 3 : 2;
      if (depth > maxDepth) return;
      if (t.name.startsWith('__')) return;
      if (referencedTypes.has(t.name)) return;
      if (isInputObjectType(t) || isObjectType(t) || isEnumType(t)) {
        referencedTypes.set(t.name, t);
        if (depth < maxDepth && (isInputObjectType(t) || isObjectType(t))) {
          for (const f of Object.values(t.getFields())) {
            const inner = getNamedType(f.type as GraphQLType);
            if (inner) collectType(inner, depth + 1);
          }
        }
      }
    };

    for (const rawName of names.slice(0, 5)) {
      const name = rawName.trim();
      const qField = queryFields[name];
      const mField = mutationFields[name];
      const field = qField ?? mField;
      const kind = qField ? 'query' : mField ? 'mutation' : null;
      if (!field || !kind) {
        blocks.push(`# Операция "${name}" не найдена в схеме.`);
        continue;
      }

      const argsStr = field.args
        .map((a) => {
          const argNamed = getNamedType(a.type);
          if (argNamed) collectType(argNamed, 0);
          return `${a.name}: ${a.type.toString()}`;
        })
        .join(', ');
      const retNamed = getNamedType(field.type);
      if (retNamed) collectType(retNamed, 0);

      const desc = field.description ? `# ${field.description.replace(/\n+/g, ' ')}\n` : '';
      blocks.push(`${desc}${kind} ${name}(${argsStr}): ${field.type.toString()}`);
    }

    const typeDefs: string[] = [];
    for (const t of referencedTypes.values()) {
      if (isEnumType(t)) {
        typeDefs.push(`enum ${t.name} { ${t.getValues().map((v) => v.name).join(' | ')} }`);
      } else if (isInputObjectType(t)) {
        const fields = Object.values(t.getFields())
          .map((f) => `  ${f.name}: ${f.type.toString()}`)
          .join('\n');
        typeDefs.push(`input ${t.name} {\n${fields}\n}`);
      } else if (isObjectType(t)) {
        const fields = Object.values(t.getFields())
          .slice(0, 35)
          .map((f) => `  ${f.name}: ${f.type.toString()}`)
          .join('\n');
        typeDefs.push(`type ${t.name} {\n${fields}\n}`);
      }
    }

    return [...blocks, '', ...typeDefs].join('\n');
  }

  /**
   * Возвращает понятные русские описания операций из схемы (для отображения пользователю в шагах).
   */
  getHumanDescriptions(names: string[]): string[] {
    const ops = this.ensureIndex();
    const map = new Map(ops.map((o) => [o.name, o.description]));
    const result: string[] = [];
    for (const raw of names) {
      const desc = map.get(raw.trim());
      if (desc) {
        const short = desc.split(/[\n.]/)[0].trim().slice(0, 70);
        if (short && !result.includes(short)) result.push(short);
      }
    }
    return result;
  }

  /**
   * Извлекает понятные русские описания корневых полей из GraphQL-запроса.
   */
  describeQueryDocument(source: string): string {
    try {
      const ast = parse(source);
      const rootNames: string[] = [];
      for (const def of ast.definitions) {
        if (def.kind === 'OperationDefinition') {
          for (const sel of def.selectionSet.selections) {
            if (sel.kind === 'Field') rootNames.push(sel.name.value);
          }
        }
      }
      const descs = this.getHumanDescriptions(rootNames);
      if (descs.length > 0) return descs.slice(0, 2).join(', ');
    } catch {
      // ignore
    }
    return '';
  }

  /**
   * Валидация AST: проверяет, что запрос синтаксически корректен, содержит ровно одну
   * операцию нужного типа и не обращается к служебным или собственным полям aiAssistant*.
   */
  validateAst(source: string, expectedOperation: 'query' | 'mutation'): { ok: boolean; error?: string } {
    try {
      const ast = parse(source);
      const ops = ast.definitions.filter((d) => d.kind === 'OperationDefinition');
      if (ops.length !== 1) {
        return { ok: false, error: 'Документ должен содержать ровно одну GraphQL-операцию.' };
      }
      const op = ops[0];
      if (op.kind !== 'OperationDefinition' || op.operation !== expectedOperation) {
        return {
          ok: false,
          error: `Ожидалась операция типа "${expectedOperation}", получено "${op.kind === 'OperationDefinition' ? op.operation : op.kind}".`,
        };
      }

      let forbiddenField: string | null = null;
      visit(ast, {
        Field(node) {
          const name = node.name.value;
          if (name.startsWith('aiAssistant') || name.startsWith('_')) {
            forbiddenField = name;
            return false;
          }
          return undefined;
        },
      });
      if (forbiddenField) {
        return { ok: false, error: `Обращение к служебному полю "${forbiddenField}" запрещено.` };
      }

      return { ok: true };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Выполнение GraphQL-запроса/мутации через локальный HTTP-контур controller
   * со СТРОГИМ пробросом Authorization-заголовка текущего пользователя.
   * Это гарантирует прохождение всех NestJS Guards, RightsGuard и @auth директив.
   */
  async executeAsUser(params: {
    document: string;
    variables?: Record<string, unknown>;
    authHeader: string;
    expectedOperation: 'query' | 'mutation';
  }): Promise<{ data?: unknown; errors?: unknown; truncated?: boolean }> {
    const check = this.validateAst(params.document, params.expectedOperation);
    if (!check.ok) {
      return { errors: [{ message: check.error }] };
    }

    const port = appConfig.port || 2998;
    const url = `http://127.0.0.1:${port}/v1/graphql`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: params.authHeader,
        },
        body: JSON.stringify({
          query: params.document,
          variables: params.variables ?? {},
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsed: { data?: unknown; errors?: unknown };
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return { errors: [{ message: `HTTP ${response.status}: ${rawText.slice(0, 400)}` }] };
      }

      const serialized = JSON.stringify(parsed);
      if (serialized.length > MAX_RESULT_BYTES) {
        return {
          data: serialized.slice(0, MAX_RESULT_BYTES) + '… [обрезано]',
          errors: parsed.errors,
          truncated: true,
        };
      }
      return parsed;
    } catch (err: unknown) {
      return {
        errors: [{ message: err instanceof Error ? err.message : String(err) }],
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
