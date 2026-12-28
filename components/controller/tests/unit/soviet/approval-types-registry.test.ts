/**
 * Гейт-храповик единственного реестра одобрений председателя.
 *
 * Все типы предварительных одобрений председателя (`Soviet::create_approval` →
 * `soviet::createapprv`) обязаны быть описаны в двух местах:
 *  1) в наборе `approval_actions` контракта (`contracts/cpp/lib/consts.hpp`),
 *     который проверяет `soviet::createapprv` и `soviet::automate` в цепи;
 *  2) в едином реестре `approvalTypesRegistry` пакета `@coopenomics/docs-templates`,
 *     который читают робот совета и стол председателя.
 *
 * Тест вычитывает все вызовы `create_approval` / `"createapprv"_n` из исходников
 * контрактов и падает, если новый тип не заведён под контроль робота.
 */
import fs from 'node:fs';
import path from 'node:path';
import { approvalTypesRegistry } from '@coopenomics/docs-templates';
import {
  CONTRACTS_DIR,
  constsNameSet,
  contractNameConstants,
  contractSources,
  parseCallArguments,
  resolveNameExpression,
} from './contract-source-parser.util';

/** Типы одобрений, которые контракты заводят через `create_approval` / `createapprv`. */
function approvalTypesFromContracts(): Map<string, string[]> {
  const files = contractSources();
  const constants = contractNameConstants(files);
  const found = new Map<string, string[]>();

  const remember = (type: string | null, file: string) => {
    if (!type) return;
    const places = found.get(type) ?? [];
    places.push(path.relative(CONTRACTS_DIR, file));
    found.set(type, places);
  };

  for (const file of files) {
    if (file.endsWith(path.join('lib/core/soviet/soviet.hpp'))) continue;
    const text = fs.readFileSync(file, 'utf-8');
    // Хелпер: create_approval(calling_contract, coopname, username, document, type, ...)
    for (const match of text.matchAll(/create_approval\s*\(/g)) {
      const open = match.index! + match[0].length - 1;
      const args = parseCallArguments(text, open);
      if (args.length > 4) remember(resolveNameExpression(args[4], constants), file);
    }
    // Прямой вызов: action(..., "createapprv"_n, std::make_tuple(coopname, username, document, type, ...))
    for (const match of text.matchAll(/"createapprv"_n[\s\S]{0,120}?make_tuple\s*\(/g)) {
      const open = match.index! + match[0].length - 1;
      const args = parseCallArguments(text, open);
      if (args.length > 3) remember(resolveNameExpression(args[3], constants), file);
    }
  }
  return found;
}

describe('Реестр одобрений председателя сверен с контрактами', () => {
  const registry = approvalTypesRegistry;
  const approvals = approvalTypesFromContracts();

  it('контракты разобраны: вызовы create_approval найдены', () => {
    expect(approvals.size).toBeGreaterThan(10);
  });

  it('каждое одобрение реестра действительно вызывается контрактом', () => {
    const missing = Object.keys(registry).filter((type) => !approvals.has(type));
    expect(missing).toEqual([]);
  });

  it('каждое одобрение контракта заведено в approvalTypesRegistry', () => {
    const unknown = [...approvals.keys()].filter((type) => !(type in registry));
    expect(unknown).toEqual([]);
  });

  it('все типы одобрений объявлены в approval_actions контракта', () => {
    const declared = new Set(constsNameSet('approval_actions'));
    const undeclared = [...approvals.keys()].filter((type) => !declared.has(type));
    expect(undeclared).toEqual([]);
  });

  it('в approval_actions нет мёртвых типов без вызовов в контрактах', () => {
    const declared = constsNameSet('approval_actions');
    const stale = declared.filter((type) => !approvals.has(type));
    expect(stale).toEqual([]);
  });

  it('расширение-владелец указано именем из реестра расширений платформы', () => {
    const allowed = new Set(['capital', 'market', 'trustee', 'edubridge']);
    const wrong = Object.values(registry).filter((info) => info.extension !== null && !allowed.has(info.extension));
    expect(wrong).toEqual([]);
  });
});
