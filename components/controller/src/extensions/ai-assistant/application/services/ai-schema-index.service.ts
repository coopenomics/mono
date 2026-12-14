// i18n-ignore-file: системные описания доменов GraphQL и валидатор AST для LLM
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
  type DocumentNode,
  type GraphQLField,
  type GraphQLNamedType,
  type GraphQLType,
} from 'graphql';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import { collectObservedUsernames, stripPiiFromToolOutput } from './ai-output-formatter.service';

export interface IndexedOperation {
  name: string;
  kind: 'query' | 'mutation';
  domain: string;
  description: string;
  searchText: string;
  councilOnly: boolean;
}

const DOMAIN_RULES: Array<{
  domain: string;
  label: string;
  namePatterns: RegExp[];
  patterns: RegExp[];
  councilOnly?: boolean;
}> = [
  {
    domain: 'chairman',
    label: 'Совет и председатель (решения, повестка, одобрения, участники совета)',
    namePatterns: [/^chairman/i, /^soviet/i, /^agenda/i, /FreeDecision/i, /Decision/i, /Agenda/i],
    patterns: [/совет/i, /председател/i, /протокол/i, /повестк/i],
    councilOnly: true,
  },
  {
    domain: 'capital',
    label: 'Благорост (проекты, компоненты, задачи, коммиты, результаты, голосования)',
    namePatterns: [/^capital/i, /blagorost/i],
    patterns: [/благорост/i, /проект/i, /задач/i, /коммит/i, /результат/i],
  },
  {
    domain: 'expenses',
    label: 'Расходы и касса (планы расходов, служебные записки, авансы, контрагенты)',
    namePatterns: [/^expense/i],
    patterns: [/расход/i, /аванс/i, /контрагент/i, /касс/i],
  },
  {
    domain: 'reports',
    label: 'Отчётность и реестры (бухгалтерская, налоговая отчётность)',
    namePatterns: [/^reports/i],
    patterns: [/отч[её]т/i, /фнс/i, /баланс/i],
    councilOnly: true,
  },
  {
    domain: 'wallet',
    label: 'Кошелёк и платежи (паевые взносы, возвраты, способы оплаты)',
    namePatterns: [/^wallet/i, /^payment/i, /^withdraw/i, /^deposit/i, /wallet/i, /payment/i, /withdraw/i, /deposit/i],
    patterns: [/взнос/i, /кошел[её]к/i, /плат[её]ж/i],
  },
  {
    domain: 'documents',
    label: 'Документы и заявления (генерация, подписи, соглашения)',
    namePatterns: [/^document/i, /agreement/i, /statement/i],
    patterns: [/документ/i, /заявлен/i, /соглашен/i],
  },
  {
    domain: 'apps',
    label: 'Каталог приложений и расширения узла',
    namePatterns: [/^apps/i, /extension/i, /catalog/i],
    patterns: [/приложен/i, /расширен/i],
  },
  {
    domain: 'accounts',
    label: 'Пайщики, учётные записи, участки и организация',
    namePatterns: [/^participant/i, /^meet/i, /account/i, /participant/i, /member/i, /branch/i, /cooperative/i, /organization/i],
    patterns: [/пайщик/i, /участк/i, /кооператив/i],
  },
];

export function resolveOperationDomain(
  name: string,
  description: string
): { domain: string; councilOnly: boolean } {
  const matched =
    DOMAIN_RULES.find((rule) => rule.namePatterns.some((p) => p.test(name))) ??
    DOMAIN_RULES.find((rule) => rule.patterns.some((p) => p.test(description)));
  return {
    domain: matched?.domain ?? 'other',
    councilOnly: Boolean(matched?.councilOnly),
  };
}

const MAX_RESULT_BYTES = 12_000;
const MAX_AST_DEPTH = 8;
const MAX_AST_FIELDS = 60;

function isForbiddenServiceField(name: string): boolean {
  return name.startsWith('aiAssistant') || name.startsWith('__') || name === '_service' || name === '_entities';
}

function tokenizeSearchTerms(rawSearch: string): string[] {
  return rawSearch
    .toLowerCase()
    .split(/\s+/)
    .map((s) => s.replace(/[^a-zа-яё0-9_]/gi, '').trim())
    .filter((s) => s.length >= 2)
    .map((s) => (s.length >= 6 ? s.slice(0, s.length - 2) : s));
}

function scoreOperation(op: IndexedOperation, terms: string[]): number {
  if (terms.length === 0) return 1;
  const nameLower = op.name.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (nameLower.includes(term)) score += 3;
    else if (op.searchText.includes(term)) score += 1;
  }
  return score;
}

function formatReferencedTypes(referencedTypes: Map<string, GraphQLNamedType>): string[] {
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
  return typeDefs;
}

function isSupportedSchemaType(t: GraphQLNamedType): boolean {
  return isInputObjectType(t) || isObjectType(t) || isEnumType(t);
}

function collectTypeRecursive(
  t: GraphQLNamedType,
  depth: number,
  referencedTypes: Map<string, GraphQLNamedType>
): void {
  const maxDepth = isInputObjectType(t) ? 3 : 2;
  if (!isSupportedSchemaType(t) || depth > maxDepth || t.name.startsWith('__') || referencedTypes.has(t.name)) {
    return;
  }
  referencedTypes.set(t.name, t);
  if (depth >= maxDepth || isEnumType(t)) return;
  const fieldsObj = (t as { getFields(): Record<string, GraphQLField<unknown, unknown>> }).getFields();
  for (const f of Object.values(fieldsObj)) {
    const inner = getNamedType(f.type as GraphQLType);
    if (inner) collectTypeRecursive(inner, depth + 1, referencedTypes);
  }
}

function inspectAstLimits(ast: DocumentNode): {
  forbiddenField: string | null;
  hasAlias: boolean;
  hasFragment: boolean;
  maxDepth: number;
  fieldCount: number;
} {
  let forbiddenField: string | null = null;
  let hasAlias = false;
  let hasFragment = false;
  let currentDepth = 0;
  let maxDepth = 0;
  let fieldCount = 0;

  visit(ast, {
    Field: {
      enter(node) {
        currentDepth += 1;
        fieldCount += 1;
        if (currentDepth > maxDepth) maxDepth = currentDepth;
        if (node.alias) {
          hasAlias = true;
          return false;
        }
        if (isForbiddenServiceField(node.name.value)) {
          forbiddenField = node.name.value;
          return false;
        }
        return undefined;
      },
      leave() {
        currentDepth -= 1;
      },
    },
    FragmentDefinition() {
      hasFragment = true;
      return false;
    },
    FragmentSpread() {
      hasFragment = true;
      return false;
    },
    InlineFragment() {
      hasFragment = true;
      return false;
    },
  });

  return { forbiddenField, hasAlias, hasFragment, maxDepth, fieldCount };
}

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
    this.collectFields(schema.getQueryType()?.getFields(), 'query', ops);
    this.collectFields(schema.getMutationType()?.getFields(), 'mutation', ops);

    this.index = ops;
    this.logger.log(`AI GraphQL index built: ${ops.length} operations`);
    return ops;
  }

  private collectFields(
    fieldsMap: Record<string, GraphQLField<unknown, unknown>> | undefined,
    kind: 'query' | 'mutation',
    ops: IndexedOperation[]
  ): void {
    if (!fieldsMap) return;
    for (const [name, field] of Object.entries(fieldsMap)) {
      if (isForbiddenServiceField(name) || name.startsWith('_')) continue;
      const description = (field.description ?? '').trim();
      const { domain, councilOnly } = resolveOperationDomain(name, description);
      ops.push({
        name,
        kind,
        domain,
        description,
        searchText: `${name} ${description} ${domain}`.toLowerCase(),
        councilOnly,
      });
    }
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

    return Array.from(counts.entries()).map(([domain, c]) => {
      const label = this.domainLabels.get(domain) ?? domain;
      return `- ${domain}: ${label} (query: ${c.q}, mutation: ${c.m})`;
    }).join('\n');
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
    const terms = tokenizeSearchTerms(params.search ?? '');

    const scored = ops
      .filter((op) => !(op.councilOnly && !isCouncil))
      .filter((op) => !params.kind || op.kind === params.kind)
      .filter((op) => !params.domain || op.domain === params.domain)
      .map((op) => ({ op, score: scoreOperation(op, terms) }))
      .filter((entry) => entry.score > 0);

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
  getOperationDetails(
    names: string[],
    roleGroup: 'chairman' | 'council' | 'participant' = 'chairman'
  ): string {
    const schema = this.getSchema();
    const queryFields = schema.getQueryType()?.getFields() ?? {};
    const mutationFields = schema.getMutationType()?.getFields() ?? {};
    const indexedByName = new Map(this.ensureIndex().map((o) => [o.name, o]));
    const isCouncil = roleGroup === 'chairman' || roleGroup === 'council';

    const referencedTypes = new Map<string, GraphQLNamedType>();
    const blocks = names.slice(0, 5).map((rawName) =>
      this.describeSingleOperation(rawName.trim(), {
        queryFields,
        mutationFields,
        indexedByName,
        isCouncil,
        referencedTypes,
      })
    );

    const typeDefs = formatReferencedTypes(referencedTypes);
    return [...blocks, '', ...typeDefs].join('\n');
  }

  private describeSingleOperation(
    name: string,
    ctx: {
      queryFields: Record<string, GraphQLField<unknown, unknown>>;
      mutationFields: Record<string, GraphQLField<unknown, unknown>>;
      indexedByName: Map<string, IndexedOperation>;
      isCouncil: boolean;
      referencedTypes: Map<string, GraphQLNamedType>;
    }
  ): string {
    const indexed = ctx.indexedByName.get(name);
    if (isForbiddenServiceField(name) || (indexed?.councilOnly && !ctx.isCouncil)) {
      return `# Операция "${name}" недоступна.`;
    }
    const qField = ctx.queryFields[name];
    const mField = ctx.mutationFields[name];
    const field = qField ?? mField;
    const kind = qField ? 'query' : mField ? 'mutation' : null;
    if (!field || !kind) {
      return `# Операция "${name}" не найдена в схеме.`;
    }
    return this.formatOperationSignature(name, kind, field, ctx.referencedTypes);
  }

  private formatOperationSignature(
    name: string,
    kind: 'query' | 'mutation',
    field: GraphQLField<unknown, unknown>,
    referencedTypes: Map<string, GraphQLNamedType>
  ): string {
    const argsStr = field.args
      .map((a) => {
        const argNamed = getNamedType(a.type);
        if (argNamed) collectTypeRecursive(argNamed, 0, referencedTypes);
        return `${a.name}: ${a.type.toString()}`;
      })
      .join(', ');
    const retNamed = getNamedType(field.type);
    if (retNamed) collectTypeRecursive(retNamed, 0, referencedTypes);

    const desc = field.description ? `# ${field.description.replace(/\n+/g, ' ')}\n` : '';
    return `${desc}${kind} ${name}(${argsStr}): ${field.type.toString()}`;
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
      const ops = ast.definitions.filter((d) => d.kind === 'OperationDefinition');
      const rootNames = ops.flatMap((op) =>
        op.kind === 'OperationDefinition'
          ? op.selectionSet.selections
              .filter((sel) => sel.kind === 'Field')
              .map((sel) => (sel.kind === 'Field' ? sel.name.value : ''))
          : []
      );
      const descs = this.getHumanDescriptions(rootNames);
      if (descs.length > 0) return descs.slice(0, 2).join(', ');
    } catch {
      // ignore
    }
    return '';
  }

  /**
   * Валидация AST: проверяет синтаксис, тип и глубину операции, количество полей
   * и отсутствие обращений к служебным или собственным полям aiAssistant*.
   */
  private validateAstLimits(ast: DocumentNode): { ok: boolean; error?: string } {
    const limits = inspectAstLimits(ast);
    if (limits.hasFragment) {
      return { ok: false, error: 'Фрагменты в GraphQL-запросах запрещены.' };
    }
    if (limits.hasAlias) {
      return { ok: false, error: 'Псевдонимы полей (aliases) в GraphQL-запросах запрещены.' };
    }
    if (limits.forbiddenField) {
      return { ok: false, error: `Обращение к служебному полю "${limits.forbiddenField}" запрещено.` };
    }
    if (limits.maxDepth > MAX_AST_DEPTH) {
      return { ok: false, error: `Превышена глубина GraphQL-запроса (максимум ${MAX_AST_DEPTH} уровней).` };
    }
    if (limits.fieldCount > MAX_AST_FIELDS) {
      return { ok: false, error: `Превышено количество полей в запросе (максимум ${MAX_AST_FIELDS}).` };
    }
    return { ok: true };
  }

  validateAst(source: string, expectedOperation: 'query' | 'mutation'): { ok: boolean; error?: string } {
    try {
      const ast = parse(source);
      const ops = ast.definitions.filter((d) => d.kind === 'OperationDefinition');
      if (ast.definitions.length !== 1 || ops.length !== 1) {
        return { ok: false, error: 'Документ должен содержать ровно одну GraphQL-операцию.' };
      }
      const op = ops[0];
      if (op.kind !== 'OperationDefinition' || op.operation !== expectedOperation) {
        return { ok: false, error: `Ожидалась операция типа "${expectedOperation}".` };
      }
      if (
        expectedOperation === 'mutation' &&
        (op.selectionSet.selections.length !== 1 || op.selectionSet.selections[0].kind !== 'Field')
      ) {
        return { ok: false, error: 'Мутация должна содержать ровно одно корневое действие.' };
      }
      return this.validateAstLimits(ast);
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Выполнение GraphQL-запроса/мутации через локальный HTTP-контур controller
   * со СТРОГИМ пробросом Authorization-заголовка текущего пользователя.
   */
  async executeAsUser(params: {
    document: string;
    variables?: Record<string, unknown>;
    authHeader: string;
    expectedOperation: 'query' | 'mutation';
    observedUsernames?: Set<string>;
  }): Promise<{ data?: unknown; errors?: unknown; truncated?: boolean }> {
    const check = this.validateAst(params.document, params.expectedOperation);
    if (!check.ok) {
      return { errors: [{ message: check.error }] };
    }

    const url = `http://127.0.0.1:${process.env.PORT || 2998}/v1/graphql`;
    const controller = new AbortController();
    // timing: timeout — предел ожидания локального GraphQL-запроса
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
        redirect: 'error',
      });

      const rawText = await response.text();
      return this.parseAndSanitizeGraphqlResponse(response.status, rawText, params.observedUsernames);
    } catch (err: unknown) {
      return { errors: [{ message: err instanceof Error ? err.message : String(err) }] };
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseAndSanitizeGraphqlResponse(
    status: number,
    rawText: string,
    observedUsernames?: Set<string>
  ): { data?: unknown; errors?: unknown; truncated?: boolean } {
    let parsed: { data?: unknown; errors?: unknown };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { errors: [{ message: `HTTP ${status}: ${rawText.slice(0, 400)}` }] };
    }

    if (observedUsernames && parsed.data !== undefined) {
      collectObservedUsernames(parsed.data, observedUsernames);
    }
    const sanitizedData = parsed.data !== undefined ? stripPiiFromToolOutput(parsed.data) : undefined;
    const sanitizedErrors = parsed.errors !== undefined ? stripPiiFromToolOutput(parsed.errors) : undefined;
    const sanitized = { data: sanitizedData, errors: sanitizedErrors };
    const serialized = JSON.stringify(sanitized);
    if (serialized.length > MAX_RESULT_BYTES) {
      return {
        data: serialized.slice(0, MAX_RESULT_BYTES) + '… [обрезано]',
        errors: sanitizedErrors,
        truncated: true,
      };
    }
    return sanitized;
  }
}
