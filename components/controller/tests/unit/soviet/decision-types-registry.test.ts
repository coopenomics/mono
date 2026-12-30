/**
 * Гейт единственного реестра решений совета.
 *
 * Список автоматизируемых решений живёт в одном файле — `decisionTypesRegistry`
 * пакета `@coopenomics/docs-templates`. Реестр сверяется с исходниками контрактов:
 * тест сам вычитывает все вызовы повестки (`soviet::createagenda`) и падает,
 * если тип не описан ни в реестре, ни в списке неавтоматизируемых ниже.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Registry, decisionTypesRegistry } from '@coopenomics/docs-templates';
import {
  CONTRACTS_DIR,
  constsNameSet,
  contractNameConstants,
  contractSources,
  parseCallArguments,
  resolveNameExpression,
} from './contract-source-parser.util';

/**
 * Повестки, которые контракт заводит, но робот автоматизировать не может, —
 * с причиной. Когда шаблон протокола добавлен — тип переносится в реестр,
 * строка удаляется из этого списка.
 */
const NOT_AUTOMATABLE: Record<string, string> = {
  createexp: 'служебная записка-смета о расходах: шаблон протокола не описан',
  ledgerwthd: 'списание со счёта через реестр проводок: шаблон протокола не описан',
  capresexpns: 'выплата по расходам задания: шаблон протокола не описан',
  capwthdrprog: 'возврат членских взносов по программе: шаблон протокола не описан',
  createdebt: 'заём под будущее задание: шаблон протокола не описан',
  createprj: 'повестка проекта Благороста: шаблон протокола не описан',
  // Федерация v4.0 (Эпик 1, 99D-3): шаблоны протоколов оформляются в Эпике 7 (99D-9)
  // и переносятся в decisionTypesRegistry пакета @coopenomics/docs-templates.
  iclink: 'установление федеративной связи: шаблон протокола переносится в Эпике 7 (99D-9)',
  icpause: 'временная пауза федеративной связи: шаблон протокола переносится в Эпике 7 (99D-9)',
  icresume: 'возобновление федеративной связи: шаблон протокола переносится в Эпике 7 (99D-9)',
  icsuspend: 'выход из федеративной связи: шаблон протокола переносится в Эпике 7 (99D-9)',
};

/** Типы повесток, которые контракты заводят на самом деле. */
function agendaTypesFromContracts(): Map<string, string[]> {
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
    const text = fs.readFileSync(file, 'utf-8');
    // Хелпер: create_agenda(calling_contract, coopname, username, type, ...)
    for (const match of text.matchAll(/create_agenda\s*\(/g)) {
      const open = match.index! + match[0].length - 1;
      const args = parseCallArguments(text, open);
      if (args.length > 3) remember(resolveNameExpression(args[3], constants), file);
    }
    // Прямой вызов: action(..., "createagenda"_n, std::make_tuple(coopname, username, type, ...))
    for (const match of text.matchAll(/"createagenda"_n[\s\S]{0,120}?make_tuple\s*\(/g)) {
      const open = match.index! + match[0].length - 1;
      const args = parseCallArguments(text, open);
      if (args.length > 2) remember(resolveNameExpression(args[2], constants), file);
    }
  }
  return found;
}

describe('Реестр решений совета сверен с контрактами', () => {
  const registry = decisionTypesRegistry;
  const agenda = agendaTypesFromContracts();

  it('контракты вообще разобраны: повестки найдены', () => {
    expect(agenda.size).toBeGreaterThan(5);
  });

  it('каждое решение реестра контракт действительно выносит на голосование', () => {
    const missing = Object.keys(registry).filter((type) => !agenda.has(type));
    expect(missing).toEqual([]);
  });

  it('каждая повестка контракта либо в реестре, либо объявлена неавтоматизируемой', () => {
    const unknown = [...agenda.keys()].filter((type) => !(type in registry) && !(type in NOT_AUTOMATABLE));
    expect(unknown).toEqual([]);
  });

  it('список неавтоматизируемых не протух: каждая строка про живую повестку', () => {
    const stale = Object.keys(NOT_AUTOMATABLE).filter((type) => !agenda.has(type) || type in registry);
    expect(stale).toEqual([]);
  });

  it('все живые повестки объявлены в soviet_actions контракта', () => {
    const declared = new Set(constsNameSet('soviet_actions'));
    const undeclaredTypes = [...agenda.keys()].filter((type) => !declared.has(type));
    expect(undeclaredTypes).toEqual([]);
  });

  it('у каждого решения есть шаблон протокола из реестра документов', () => {
    const known = new Set(
      Object.values(Registry as Record<string, { registry_id?: number }>)
        .map((document) => document?.registry_id)
        .filter((id): id is number => typeof id === 'number')
    );
    const broken = Object.values(registry).filter((info) => !known.has(info.protocol_registry_id));
    expect(broken).toEqual([]);
  });

  it('расширение-владелец указано именем из реестра расширений платформы', () => {
    const allowed = new Set(['capital', 'market', 'trustee', 'edubridge']);
    const wrong = Object.values(registry).filter((info) => info.extension !== null && !allowed.has(info.extension));
    expect(wrong).toEqual([]);
  });
});
