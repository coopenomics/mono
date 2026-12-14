import { Inject, Injectable } from '@nestjs/common';
import { ACCOUNT_PORT, type IAccountPort } from '@coopenomics/innercoop';

export interface IAiOutputHookContext {
  /** Множество логинов пайщиков, встретившихся в данных GraphQL в текущем ходе. */
  observedUsernames: ReadonlySet<string>;
}

export interface IAiOutputHook {
  readonly name: string;
  apply(text: string, ctx: IAiOutputHookContext): Promise<string> | string;
}

const USERNAME_FIELD_NAMES = new Set([
  'username',
  'member',
  'actor',
  'chairman',
  'creator',
  'recipient',
  'sender',
  'initiator',
  'author',
  'account',
  'payer',
  'payee',
  'owner',
  'user',
  'contributor',
]);

const PII_FIELD_NAMES = new Set([
  'first_name',
  'last_name',
  'middle_name',
  'email',
  'phone',
  'passport',
  'series',
  'number',
  'issued_by',
  'issued_at',
  'code',
  'inn',
  'snils',
  'ogrn',
  'kpp',
  'short_name',
  'full_name',
  'full_address',
  'fact_address',
  'birthdate',
  'birth_place',
  'card_number',
  'account_number',
  'bik',
  'corr',
  'html',
  'meta',
  'binary',
]);

const EOS_USERNAME_RE = /^[a-z1-5]{2,12}$/;
const DISPLAY_NAME_TTL_MS = 10 * 60 * 1000;
const MAX_DISPLAY_NAME_CACHE_SIZE = 2000;

function collectFromObject(obj: Record<string, unknown>, target: Set<string>, depth: number): void {
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      if (USERNAME_FIELD_NAMES.has(key.toLowerCase()) && EOS_USERNAME_RE.test(val)) {
        target.add(val);
      }
      continue;
    }
    if (val && typeof val === 'object') {
      collectObservedUsernames(val, target, depth + 1);
    }
  }
}

/**
 * Извлекает все логины пайщиков из сырого JSON-ответа GraphQL, чтобы
 * затем безопасно подставить ФИО на стороне сервера без передачи ПДн в LLM.
 */
export function collectObservedUsernames(value: unknown, target: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 8) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectObservedUsernames(item, target, depth + 1);
    }
    return;
  }
  collectFromObject(value as Record<string, unknown>, target, depth);
}

/**
 * Рекурсивно маскирует чувствительные поля ПДн перед отправкой ответа GraphQL во внешнюю LLM,
 * оставляя технические идентификаторы (username, id), суммы, статусы и даты.
 */
export function stripPiiFromToolOutput(value: unknown, depth = 0): unknown {
  if (!value || typeof value !== 'object' || depth > 12) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPiiFromToolOutput(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (PII_FIELD_NAMES.has(key.toLowerCase())) {
      // i18n-ignore: маркер маскирования ПДн для LLM
      out[key] = val === null || val === undefined || val === '' ? val : '[скрыто]';
    } else {
      out[key] = stripPiiFromToolOutput(val, depth + 1);
    }
  }
  return out;
}

/**
 * Форматирует id бухгалтерского счёта, хранящегося ×1000 (51000 → 51, 76001 → 76.1).
 */
function formatLedgerAccountCode(rawId: number): string {
  const main = Math.floor(rawId / 1000);
  const sub = rawId % 1000;
  return sub === 0 ? String(main) : `${main}.${sub}`;
}

/**
 * Форматирует сумму блокчейна (400.0000 RUB → 400,00 ₽; 1500.0000 AXON → 1 500,00 AXON).
 */
function formatMoneyNumber(rawNum: string, currency: string): string {
  const normalized = rawNum.replace(/\s+/g, '').replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num)) return `${rawNum} ${currency}`;
  const [intPart, decPart] = num.toFixed(2).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  const upper = currency.toUpperCase();
  // enum-literal: символ валюты блокчейна для значка ₽
  const sym = upper === 'RUB' ? '₽' : upper;
  return `${grouped},${decPart}\u00A0${sym}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Расширяемый конвейер постобработки ответов ИИ-помощника.
 * Выполняется строго на сервере кооператива ПОСЛЕ ответа LLM:
 *  - не тратит токены контекста;
 *  - не передаёт ФИО пайщиков во внешнюю нейросеть (152-ФЗ);
 *  - приводит блокчейн-форматы (деньги, счета бухучёта) к канону интерфейса.
 */
@Injectable()
export class AiOutputFormatterService {
  private readonly displayNameCache = new Map<string, { name: string | null; expiresAt: number }>();
  private readonly hooks: IAiOutputHook[];

  constructor(@Inject(ACCOUNT_PORT) private readonly accounts: IAccountPort) {
    this.hooks = [
      this.createLedgerAccountHook(),
      this.createMoneyFormatHook(),
      this.createUsernameToDisplayNameHook(),
    ];
  }

  async format(text: string, ctx: IAiOutputHookContext): Promise<string> {
    if (!text) return text;
    let current = text;
    for (const hook of this.hooks) {
      current = await hook.apply(current, ctx);
    }
    return current;
  }

  private setDisplayNameCache(username: string, name: string | null, expiresAt: number): void {
    if (this.displayNameCache.has(username)) {
      this.displayNameCache.delete(username);
    } else if (this.displayNameCache.size >= MAX_DISPLAY_NAME_CACHE_SIZE) {
      const oldestKey = this.displayNameCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.displayNameCache.delete(oldestKey);
      }
    }
    this.displayNameCache.set(username, { name, expiresAt });
  }

  private async resolveDisplayName(username: string): Promise<string | null> {
    const now = Date.now();
    const cached = this.displayNameCache.get(username);
    if (cached && cached.expiresAt > now) {
      return cached.name;
    }
    try {
      const display = (await this.accounts.getDisplayName(username))?.trim() || null;
      const result = display && display !== username ? display : null;
      this.setDisplayNameCache(username, result, now + DISPLAY_NAME_TTL_MS);
      return result;
    } catch {
      this.setDisplayNameCache(username, null, now + 60_000);
      return null;
    }
  }

  private createLedgerAccountHook(): IAiOutputHook {
    const isKnownAccountId = (n: number): boolean => n >= 10000 && n <= 99999 && n % 1000 <= 99;
    return {
      name: 'ledger-account',
      apply(text: string): string {
        // Преобразуем 5-значные коды счетов только при явном упоминании счёта/субсчёта/Дт/Кт
        return text.replace(
          /((?:субсч[её]т[ауеом]*|сч[её]т[ауеом]*|дт|кт|дебет[ауе]?|кредит[ауе]?|account[_\s]?id)\s*[:№#]?\s*)(\d{5})\b/gi,
          (match, prefix: string, digits: string) => {
            const n = Number(digits);
            return isKnownAccountId(n) ? `${prefix}${formatLedgerAccountCode(n)}` : match;
          }
        );
      },
    };
  }

  private createMoneyFormatHook(): IAiOutputHook {
    return {
      name: 'money-asset',
      apply(text: string): string {
        return text.replace(
          /\b(\d[\d\s]*[.,]\d{4})\s*(RUB|AXON)\b/gi,
          (_m, amount: string, currency: string) => formatMoneyNumber(amount, currency)
        );
      },
    };
  }

  private async buildReplacements(usernames: ReadonlySet<string>): Promise<Map<string, string>> {
    const replacements = new Map<string, string>();
    await Promise.all(
      Array.from(usernames).map(async (uname) => {
        const display = await this.resolveDisplayName(uname);
        if (display) replacements.set(uname, display);
      })
    );
    return replacements;
  }

  private createUsernameToDisplayNameHook(): IAiOutputHook {
    return {
      name: 'username-to-display-name',
      apply: async (text: string, ctx: IAiOutputHookContext): Promise<string> => {
        if (ctx.observedUsernames.size === 0) return text;
        const replacements = await this.buildReplacements(ctx.observedUsernames);
        if (replacements.size === 0) return text;

        // Защищаем блоки кода, инлайн-код, Markdown-ссылки и голые URL
        const slots: string[] = [];
        const protectPattern = /```[\s\S]*?```|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)<>]+/g;
        const protectedText = text.replace(protectPattern, (m) => {
          const idx = slots.length;
          slots.push(m);
          return `@@LINK_SLOT_${idx}@@`;
        });

        const sortedNames = Array.from(replacements.keys()).sort((a, b) => b.length - a.length);
        const combinedPattern = sortedNames.map(escapeRegex).join('|');
        const re = new RegExp(`(?<![a-zA-Z0-9_.-])(?:${combinedPattern})(?![a-zA-Z0-9_.-])`, 'g');
        const replaced = protectedText.replace(re, (matched) => replacements.get(matched) ?? matched);

        return replaced.replace(/@@LINK_SLOT_(\d+)@@/g, (_m, idx: string) => slots[Number(idx)] ?? '');
      },
    };
  }
}
