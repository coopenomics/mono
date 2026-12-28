/**
 * Общий разбор вызовов контрактов C++ для гейтов-храповиков реестров робота
 * (`decision-types-registry.test.ts` и `approval-types-registry.test.ts`).
 */
import fs from 'node:fs';
import path from 'node:path';

export const CONTRACTS_DIR = path.resolve(__dirname, '../../../../contracts/cpp');

/** Все исходные файлы `.cpp` и `.hpp` в дереве контрактов. */
export function contractSources(dir: string = CONTRACTS_DIR): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...contractSources(full));
    else if (/\.(cpp|hpp)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Именованные константы контрактов: `constexpr eosio::name X = "value"_n`. */
export function contractNameConstants(files: string[]): Map<string, string> {
  const table = new Map<string, string>();
  const declaration = /(?:constexpr|const)\s+eosio::name\s+(\w+)\s*=\s*"([a-z1-5.]*)"_n/g;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf-8');
    for (const match of text.matchAll(declaration)) table.set(match[1], match[2]);
  }
  return table;
}

/** Аргументы вызова, начиная с открывающей скобки: разбор по верхнему уровню. */
export function parseCallArguments(text: string, openParen: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = openParen; i < text.length; i++) {
    const char = text[i];
    if (char === '(') {
      depth++;
      if (depth === 1) continue;
    }
    if (char === ')') {
      depth--;
      if (depth === 0) {
        args.push(current);
        return args;
      }
    }
    if (char === ',' && depth === 1) {
      args.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  return args;
}

/** Имя типа из выражения аргумента: литерал, обёртка проверки или константа. */
export function resolveNameExpression(expression: string, constants: Map<string, string>): string | null {
  const cleaned = expression.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
  const literal = cleaned.match(/"([a-z1-5.]+)"_n/);
  if (literal) return literal[1];
  const identifier = cleaned.match(/([A-Za-z_]\w*)\s*\)?$/);
  if (!identifier) return null;
  return constants.get(identifier[1]) ?? null;
}

/** Имена из набора `static const std::set<eosio::name> <setName> = { ... };` в `lib/consts.hpp`. */
export function constsNameSet(setName: string): string[] {
  const text = fs.readFileSync(path.join(CONTRACTS_DIR, 'lib/consts.hpp'), 'utf-8');
  const block = text.match(new RegExp(`${setName}\\s*=\\s*\\{([\\s\\S]*?)\\};`));
  if (!block) throw new Error(`В lib/consts.hpp не найден набор ${setName}`);
  return [...block[1].matchAll(/"([a-z1-5.]+)"_n/g)].map((match) => match[1]);
}
