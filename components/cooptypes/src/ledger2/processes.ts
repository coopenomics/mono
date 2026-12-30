/**
 * Реестр типов процессов ledger2 — source of truth в контракте:
 * `components/contracts/cpp/lib/core/ledger2/processes.hpp`.
 *
 * При добавлении/переименовании процесса синхронизировать обе стороны.
 *
 * Нейминг: `p.<contract>.<noun>`, где префикс `p.` — process, далее имя
 * контракта-источника (reg/wal/cap/mkt/sov/mig), затем короткое
 * существительное процесса. Длина eosio::name ≤ 12 символов.
 */
export interface ProcessMeta {
  /** Машинный идентификатор — eosio::name в контракте. */
  type: string
  /** Контракт-источник (registrator, wallet, capital, marketplace, soviet, migration). */
  contract: string
  /** Имя C++-константы в namespace processes::<contract>::. */
  name: string
  /** Человекочитаемое название для UI. */
  human_name: string
}

export const LEDGER2_PROCESS_REGISTRY: readonly ProcessMeta[] = [
  // registrator
  { type: 'p.reg.accept',   contract: 'registrator',  name: 'ACCEPT',      human_name: 'Приём пайщика' },
  { type: 'p.reg.refund',   contract: 'registrator',  name: 'REFUND',      human_name: 'Возврат регистрационного взноса при отказе совета' },

  // wallet
  { type: 'p.wal.depo',     contract: 'wallet',       name: 'DEPOSIT',     human_name: 'Внесение паевого взноса' },
  { type: 'p.wal.wthdrw',   contract: 'wallet',       name: 'WITHDRAW',    human_name: 'Возврат паевого взноса' },

  // capital
  { type: 'p.cap.import',   contract: 'capital',      name: 'IMPORT',      human_name: 'Импорт пайщика Благорост (offline)' },
  { type: 'p.cap.invest',   contract: 'capital',      name: 'INVEST',      human_name: 'Инвестиция в ЦПП «Благорост»' },
  { type: 'p.cap.debt',     contract: 'capital',      name: 'DEBT',        human_name: 'Займ пайщику' },
  { type: 'p.cap.rid',      contract: 'capital',      name: 'RID',         human_name: 'Приём РИД в паевой фонд' },
  { type: 'p.cap.prop',     contract: 'capital',      name: 'PROPERTY',    human_name: 'Приём имущественного паевого взноса' },
  { type: 'p.cap.preimp',   contract: 'capital',      name: 'PREIMP',      human_name: 'Первичный учёт РИД-взноса до перехода на электронный учёт' },
  { type: 'p.cap.wthcap',   contract: 'capital',      name: 'WTHCAP',      human_name: 'Возврат паевого из ЦПП «Благорост» в кошелёк' },
  { type: 'p.cap.pgexp',    contract: 'capital',      name: 'PGEXP',       human_name: 'Пополнение пула программных расходов' },

  // expense
  { type: 'p.exp.expns',    contract: 'expense',      name: 'PROPOSAL',    human_name: 'Расход по служебной записке' },

  // marketplace
  { type: 'p.mkt.supply',   contract: 'marketplace',  name: 'SUPPLY',      human_name: 'Поставка-приобретение имущества пайщиком' },
  { type: 'p.mkt.return',   contract: 'marketplace',  name: 'RETURN',      human_name: 'Гарантийный возврат имущества пайщиком' },
  { type: 'p.mkt.wroff',    contract: 'marketplace',  name: 'WRITEOFF',    human_name: 'Утилизация скоропорта со склада кооператива' },
  { type: 'p.mkt.claim',    contract: 'marketplace',  name: 'CLAIM',       human_name: 'Гарантийная претензия поставщику' },
  { type: 'p.mkt.invest',   contract: 'marketplace',  name: 'INVEST',      human_name: 'Паевой взнос инициатора в кооперативный участок' },
  { type: 'p.mkt.icomp',    contract: 'marketplace',  name: 'INVEST_COMPENSATION', human_name: 'Возмещение паевого взноса инициатору кооперативного участка' },
  { type: 'p.mkt.due',      contract: 'marketplace',  name: 'DUE',         human_name: 'Списание обеспечительной части по итогу периода участка' },

  // branch — экономика кооперативного участка (requirement b6)
  { type: 'p.brn.fees',     contract: 'branch',       name: 'FEES',        human_name: 'Членские взносы кооперативного участка' },
  { type: 'p.brn.aid',      contract: 'branch',       name: 'AID',         human_name: 'Материальная помощь доверенного кооперативного участка' },
  { type: 'p.brn.spend',    contract: 'branch',       name: 'SPEND',       human_name: 'Оплата расхода кооперативного участка' },

  // fund — фонды накопления кооператива (задачи 99D-19, 99D-25: кошелёк на каждый фонд)
  { type: 'p.fnd.accum',    contract: 'fund',         name: 'ACCUM',       human_name: 'Отчисления в фонды накопления кооператива' },

  // edubridge — ЦПП «Образование» (приложение «Образовательный мост»)
  { type: 'p.edu.access',   contract: 'edubridge',    name: 'ACCESS',      human_name: 'Доступ к курсу по ЦПП «Образование»' },
  { type: 'p.edu.rid',      contract: 'edubridge',    name: 'RID',         human_name: 'Паевой взнос преподавателя результатом интеллектуальной деятельности' },
  { type: 'p.edu.teach',    contract: 'edubridge',    name: 'TEACH',       human_name: 'Участие преподавателя в хозяйственной деятельности' },
  { type: 'p.edu.spend',    contract: 'edubridge',    name: 'SPEND',       human_name: 'Расход средств ЦПП «Образование»' },
  { type: 'p.edu.retshr',   contract: 'edubridge',    name: 'RETURN_SHARE', human_name: 'Возврат членского взноса ЦПП «Образование» на паевой взнос' },
  { type: 'p.edu.wthshr',   contract: 'edubridge',    name: 'WITHDRAW_SHARE', human_name: 'Перевод паевого взноса преподавателя в ЦПП «Цифровой Кошелёк»' },

  // soviet
  { type: 'p.sov.axncnv',   contract: 'soviet',       name: 'AXN_CONVERT', human_name: 'Конвертация паевого в делегатский ЧВ' },
  { type: 'p.bil.fund',     contract: 'billing',      name: 'CONVERT',     human_name: 'Пополнение биллинг-кошелька пайщика' },
  { type: 'p.bil.pay',      contract: 'billing',      name: 'PAY',         human_name: 'Оплата инфраструктурной подписки' },

  // intercoop — Федерация v4.0 (99D-3)
  { type: 'p.ico.clear',    contract: 'intercoop',    name: 'CLEARING',    human_name: 'Клиринг и взаимозачёт по федеративной связи' },
  { type: 'p.sov.tax',      contract: 'soviet',       name: 'TAX',         human_name: 'Перечисление удержанного налога в бюджет' },
  { type: 'p.sov.spend',    contract: 'soviet',       name: 'SPEND',       human_name: 'Расход кооператива из фонда обеспечения хозяйственной деятельности' },

  // migration
  { type: 'p.mig.trans',    contract: 'migration',    name: 'TRANSIT',     human_name: 'Миграция legacy → ledger2' },

  // adjustment (ручные корректировки — общий тип процесса для o.adj.walmove + o.adj.rev)
  { type: 'p.adj.fix',      contract: 'ledger2',      name: 'CORRECTION',  human_name: 'Ручная корректировка председателя' },
] as const

const processByType = new Map<string, ProcessMeta>(
  LEDGER2_PROCESS_REGISTRY.map((p) => [p.type, p]),
)

export function getProcessMeta(type: string | null | undefined): ProcessMeta | undefined {
  if (!type) return undefined
  return processByType.get(type)
}

export function getProcessHumanName(type: string | null | undefined): string | undefined {
  return getProcessMeta(type)?.human_name
}
