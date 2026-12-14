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

const EOS_USERNAME_RE = /^[a-z1-5]{2,12}$/;
const DISPLAY_NAME_TTL_MS = 10 * 60 * 1000;

/**
 * Извлекает все логины пайщиков из сырого JSON-ответа GraphQL, чтобы
 * затем безопасно подставить ФИО на стороне сервера без передачи ПДн в LLM.
 */
export function collectObservedUsernames(value: unknown, target: Set<string>, depth = 0): void {
  if (!value || depth > 8) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectObservedUsernames(item, target, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (typeof val === 'string' && USERNAME_FIELD_NAMES.has(key.toLowerCase()) && EOS_USERNAME_RE.test(val)) {
        target.add(val);
      } else if (val && typeof val === 'object') {
        collectObservedUsernames(val, target, depth + 1);
      }
    }
  }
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
  const sym = currency.toUpperCase() === 'RUB' ? '₽' : currency.toUpperCase();
  return `${grouped},${decPart}\u00A0${sym}`;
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

  private async resolveDisplayName(username: string): Promise<string | null> {
    const now = Date.now();
    const cached = this.displayNameCache.get(username);
    if (cached && cached.expiresAt > now) {
      return cached.name;
    }
    try {
      const display = (await this.accounts.getDisplayName(username))?.trim() || null;
      const result = display && display !== username ? display : null;
      this.displayNameCache.set(username, { name: result, expiresAt: now + DISPLAY_NAME_TTL_MS });
      return result;
    } catch {
      this.displayNameCache.set(username, { name: null, expiresAt: now + 60_000 });
      return null;
    }
  }

  private createLedgerAccountHook(): IAiOutputHook {
    // Известные 5-значные коды счетов (основной счёт 10..99 × 1000 + субсчёт 0..99)
    const isKnownAccountId = (n: number): boolean => n >= 10000 && n <= 99999 && n % 1000 <= 99;
    return {
      name: 'ledger-account',
      apply(text: string): string {
        // 1) Явный контекст счёта: «счёт 51000», «счета 76000», «Дт 51000», «Кт 76000», «по счёту 86001»
        let out = text.replace(
          /((?:сч[её]т[ауеом]*|дт|кт|дебет[ауе]?|кредит[ауе]?|account[_\s]?id)\s*[:№#]?\s*)(\d{5})\b/gi,
          (match, prefix: string, digits: string) => {
            const n = Number(digits);
            return isKnownAccountId(n) ? `${prefix}${formatLedgerAccountCode(n)}` : match;
          }
        );
        // 2) Ячейки таблиц Markdown с голым 5-значным кодом счёта (| 51000 | или | 51000 -> 76000 |)
        out = out.replace(/(\|\s*)(\d{5})(\s*(?:→|->|\/|—|-)\s*)(\d{5})(\s*\|)/g, (m, a, d1, sep, d2, b) => {
          const n1 = Number(d1);
          const n2 = Number(d2);
          if (!isKnownAccountId(n1) || !isKnownAccountId(n2)) return m;
          return `${a}${formatLedgerAccountCode(n1)}${sep}${formatLedgerAccountCode(n2)}${b}`;
        });
        out = out.replace(/(\|\s*)(\d{5})(\s*\|)/g, (m, a, d, b) => {
          const n = Number(d);
          return isKnownAccountId(n) ? `${a}${formatLedgerAccountCode(n)}${b}` : m;
        });
        return out;
      },
    };
  }

  private createMoneyFormatHook(): IAiOutputHook {
    return {
      name: 'money-asset',
      apply(text: string): string {
        // Блокчейн-формат с 4 знаками после точки/запятой: 400.0000 RUB, 13800.0000 RUB, 1 500.0000 AXON
        return text.replace(
          /\b(\d[\d\s]*[.,]\d{4})\s*(RUB|AXON)\b/gi,
          (_m, amount: string, currency: string) => formatMoneyNumber(amount, currency)
        );
      },
    };
  }

  private createUsernameToDisplayNameHook(): IAiOutputHook {
    return {
      name: 'username-to-display-name',
      apply: async (text: string, ctx: IAiOutputHookContext): Promise<string> => {
        if (ctx.observedUsernames.size === 0) return text;
        const replacements = new Map<string, string>();
        await Promise.all(
          Array.from(ctx.observedUsernames).map(async (uname) => {
            const display = await this.resolveDisplayName(uname);
            if (display) {
              replacements.set(uname, display);
            }
          })
        );
        if (replacements.size === 0) return text;

        // Защищаем Markdown-ссылки [label](url), чтобы не ломать URL
        const linkSlots: string[] = [];
        let protectedText = text.replace(/\[[^\]]+\]\([^)]+\)/g, (m) => {
          const idx = linkSlots.length;
          linkSlots.push(m);
          return `\u0000LNK${idx}\u0000`;
        });

        // Сортируем от длинных к коротким и заменяем только по границам слова
        const sorted = Array.from(replacements.entries()).sort((a, b) => b[0].length - a[0].length);
        for (const [uname, display] of sorted) {
          const escaped = uname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const re = new RegExp(`(?<![a-zA-Z0-9_.-])${escaped}(?![a-zA-Z0-9_.-])`, 'g');
          protectedText = protectedText.replace(re, display);
        }

        return protectedText.replace(/\u0000LNK(\d+)\u0000/g, (_m, idx: string) => linkSlots[Number(idx)] ?? '');
      },
    };
  }
}
