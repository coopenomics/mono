/**
 * Реестр именованных операций ledger2 — source of truth в контракте:
 * `components/contracts/cpp/lib/core/ledger2/operations.hpp` (`OPERATION_REGISTRY`).
 *
 * При добавлении/переименовании операции синхронизировать обе стороны + при
 * необходимости `cpp/lib/core/ledger2/{wallets.hpp,accounts.hpp}`.
 *
 * Нейминг: `o.<contract>.<verb>`, где префикс `o.` — operation, далее имя
 * контракта-источника (reg/wal/cap/mkt/sov/mig), затем короткий глагол.
 * Длина eosio::name ≤ 12 символов (13-й символ имеет ограничение по алфавиту).
 *
 * Идентификаторы кошельков (`wallet_from`/`wallet_to`) — eosio::name с
 * префиксом `w.<contract>.<waltype>` (см. `./wallets.ts`). Пустая строка
 * (`""`) — sentinel «кошелёк вне системы» для ISSUE и BURN.
 */
import type { IName } from '../interfaces/ledger2'

export type WalletOp = 'ISSUE' | 'TRANSFER' | 'BURN' | 'NONE'

export interface OperationMeta {
  /** Машинный идентификатор — eosio::name в контракте. */
  code: string
  /**
   * Типовая принадлежность операции к процессу.
   *
   * НЕ имя нитки: имя называет контракт-инициатор и эмитит его в
   * `ledger2::apply` (см. `processes.hpp`), поэтому одна операция может идти в
   * разных процессах — членский взнос КУ (`o.brn.common`) зачисляется внутри
   * нитки поставки, а возвращается внутри нитки гарантийного возврата.
   *
   * Бэкенду это поле нужно только для записей, сделанных до появления эмиссии
   * имени: по нему выводится название процесса у исторических блоков.
   */
  process_type: string
  /** Контракт-источник. */
  contract: string
  /** Имя C++-константы в namespace operations::<contract>::. */
  name: string
  /**
   * Тип операции по кошельку. Для `kind: 'adjustment'` — null, потому что
   * реальный wallet_op зависит от исходной операции (WALMOVE = TRANSFER без Dr/Cr,
   * REVERSAL = TRANSFER/BURN в зависимости от зеркала).
   */
  wallet_op: WalletOp | null
  /** Кошелёк-источник (null для ISSUE и для adjustment-операций). */
  wallet_from: IName | null
  /** Кошелёк-приёмник (null для BURN и для adjustment-операций). */
  wallet_to: IName | null
  /** Код счёта Дт (null без бухпроводки, ADR-003: ⇔ credit == null). */
  debit: number | null
  /** Код счёта Кт (null без бухпроводки, ADR-003: ⇔ debit == null). */
  credit: number | null
  /** Человекочитаемое название для UI. */
  human_name: string
  /**
   * Тип операции:
   *   - `'standard'` (default) — параметры зашиты в контрактном OPERATION_REGISTRY,
   *     вызывается через `ledger2::apply`.
   *   - `'adjustment'` — параметры задаются динамически каждый вызов; не входит
   *     в контрактный OPERATION_REGISTRY; вызывается отдельным action
   *     (`ledger2::walmove` для WALMOVE, `ledger2::revert` для REVERSAL).
   *     UI запрещает таким операциям обычные пути и подсвечивает фильтром
   *     «Только корректировки».
   */
  kind?: 'standard' | 'adjustment'
}

export const LEDGER2_OPERATION_REGISTRY: readonly OperationMeta[] = [
  // registrator
  { code: 'o.reg.payent', process_type: 'p.reg.accept', contract: 'registrator', name: 'PAY_ENTRANCE', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.reg.entry', debit: 51, credit: 86, human_name: 'Внесение вступительного взноса пайщиком' },

  { code: 'o.reg.putmin', process_type: 'p.reg.accept', contract: 'registrator', name: 'PUT_MINSHARE', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.reg.minshr', debit: 51, credit: 80, human_name: 'Внесение минимального паевого взноса при регистрации' },

  // Двухфазный путь через совет (reguser → confirmpay → confirmreg/declinereg)
  { code: 'o.reg.inpay', process_type: 'p.reg.accept', contract: 'registrator', name: 'RECEIVE_PAYMENT', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.reg.pend', debit: 51, credit: 76, human_name: 'Приём регистрационного взноса в ожидание решения совета' },

  { code: 'o.reg.setmin', process_type: 'p.reg.accept', contract: 'registrator', name: 'SETTLE_MINSHARE', wallet_op: 'TRANSFER', wallet_from: 'w.reg.pend', wallet_to: 'w.reg.minshr', debit: 76, credit: 80, human_name: 'Зачисление минимального паевого взноса по решению совета' },

  { code: 'o.reg.setent', process_type: 'p.reg.accept', contract: 'registrator', name: 'SETTLE_ENTRANCE', wallet_op: 'TRANSFER', wallet_from: 'w.reg.pend', wallet_to: 'w.reg.entry', debit: 76, credit: 86, human_name: 'Зачисление вступительного взноса по решению совета' },

  { code: 'o.reg.refund', process_type: 'p.reg.refund', contract: 'registrator', name: 'REFUND', wallet_op: 'BURN', wallet_from: 'w.reg.pend', wallet_to: null, debit: 76, credit: 51, human_name: 'Возврат регистрационного взноса при отказе совета' },

  { code: 'o.reg.mvmin', process_type: 'p.wal.wthdrw', contract: 'registrator', name: 'MOVE_MINSHARE', wallet_op: 'TRANSFER', wallet_from: 'w.reg.minshr', wallet_to: 'w.wal.share', debit: null, credit: null, human_name: 'Перенос минимального паевого на главный при выходе из кооператива' },

  // wallet
  { code: 'o.wal.depcpl', process_type: 'p.wal.depo', contract: 'wallet', name: 'COMPLETE_DEPOSIT', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.wal.share', debit: 51, credit: 80, human_name: 'Внесение пайщиком паевого взноса' },

  { code: 'o.wal.wthreq', process_type: 'p.wal.wthdrw', contract: 'wallet', name: 'REQUEST_WITHDRAW', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.wal.wpend', debit: null, credit: null, human_name: 'Резервирование паевого под запрос на возврат' },

  { code: 'o.wal.wthdec', process_type: 'p.wal.wthdrw', contract: 'wallet', name: 'DECLINE_WITHDRAW', wallet_op: 'TRANSFER', wallet_from: 'w.wal.wpend', wallet_to: 'w.wal.share', debit: null, credit: null, human_name: 'Снятие резерва паевого после отклонения запроса на возврат' },

  { code: 'o.wal.wthcpl', process_type: 'p.wal.wthdrw', contract: 'wallet', name: 'COMPLETE_WITHDRAW', wallet_op: 'BURN', wallet_from: 'w.wal.wpend', wallet_to: null, debit: 80, credit: 51, human_name: 'Возврат паевого взноса пайщику' },

  // capital (ADR-009: единые программные кошельки `w.cap.blago`/`w.cap.gen`)
  // IMPORT — Dr 04 (НМА), не Dr 51: импорт фиксирует взнос как РИД, не деньги.
  // ACCEPT_PROPERTY — Dr 04: взносом имуществом сейчас принимаются только объекты
  // авторских прав, сразу на НМА (решение владельца 04.11.2026). Денежные взносы
  // в Благорост — INVEST.
  { code: 'o.cap.import', process_type: 'p.cap.import', contract: 'capital', name: 'IMPORT', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.blago', debit: 4, credit: 80, human_name: 'Перенос паевого взноса по ЦПП «Благорост» из офлайн-учёта' },

  { code: 'o.cap.invest', process_type: 'p.cap.invest', contract: 'capital', name: 'INVEST', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.cap.blago', debit: null, credit: null, human_name: 'Внесение инвестиции в ЦПП «Благорост»' },

  // Коммит принимается на ответственное хранение (Дт 08 / Кт 76): паевым
  // взносом результат становится по заявлению пайщика и решению совета, и
  // тогда обязательство перед владельцем коммита гасится паевым фондом
  // (o.cap.ridshr).
  { code: 'o.cap.commit', process_type: 'p.cap.rid', contract: 'capital', name: 'COMMIT_RID', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.gen', debit: 8, credit: 76, human_name: 'Приём коммита РИД на ответственное хранение по программе «Генератор»' },

  { code: 'o.cap.accept', process_type: 'p.cap.rid', contract: 'capital', name: 'ACCEPT_RID', wallet_op: 'NONE', wallet_from: null, wallet_to: null, debit: 4, credit: 8, human_name: 'Приём РИД в паевой фонд' },

  { code: 'o.cap.ridshr', process_type: 'p.cap.rid', contract: 'capital', name: 'SETTLE_RID', wallet_op: 'NONE', wallet_from: null, wallet_to: null, debit: 76, credit: 80, human_name: 'Внесение паевого взноса результатом интеллектуальной деятельности по программе «Генератор»' },

  { code: 'o.cap.actprp', process_type: 'p.cap.prop', contract: 'capital', name: 'ACCEPT_PROPERTY', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.blago', debit: 4, credit: 80, human_name: 'Внесение имущественного паевого взноса по программе «Благорост»' },

  { code: 'o.cap.preimp', process_type: 'p.cap.preimp', contract: 'capital', name: 'PREIMP', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.preimp', debit: 4, credit: 80, human_name: 'Постановка на учёт РИД-взноса до перехода на электронный учёт' },

  { code: 'o.cap.drppre', process_type: 'p.cap.import', contract: 'capital', name: 'DROP_PREIMP', wallet_op: 'BURN', wallet_from: 'w.cap.preimp', wallet_to: null, debit: 80, credit: 4, human_name: 'Закрытие пред-импорт-учёта РИД-взноса при переходе на электронный учёт' },

  { code: 'o.cap.lend', process_type: 'p.cap.debt', contract: 'capital', name: 'LEND', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.loan', debit: 58, credit: 51, human_name: 'Выдача пайщику беспроцентного займа' },

  { code: 'o.cap.repay', process_type: 'p.cap.rid', contract: 'capital', name: 'REPAY', wallet_op: 'TRANSFER', wallet_from: 'w.cap.loan', wallet_to: 'w.wal.share', debit: 80, credit: 58, human_name: 'Возврат беспроцентного займа пайщика по акту-2' },

  { code: 'o.cap.wthcap', process_type: 'p.cap.wthcap', contract: 'capital', name: 'WITHDRAW_FROM_CAPITAL', wallet_op: 'TRANSFER', wallet_from: 'w.cap.blago', wallet_to: 'w.wal.share', debit: null, credit: null, human_name: 'Возврат паевого из ЦПП «Благорост» в Цифровой Кошелёк' },

  { code: 'o.cap.cnvshr', process_type: 'p.cap.rid', contract: 'capital', name: 'CONVERT_TO_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.cap.gen', wallet_to: 'w.wal.share', debit: null, credit: null, human_name: 'Конвертация сегмента РИД в главный кошелёк' },

  { code: 'o.cap.cnvbl', process_type: 'p.cap.rid', contract: 'capital', name: 'CONVERT_TO_BLAGO', wallet_op: 'TRANSFER', wallet_from: 'w.cap.gen', wallet_to: 'w.cap.blago', debit: null, credit: null, human_name: 'Конвертация сегмента РИД в ЦПП «Благорост»' },

  { code: 'o.cap.pgtop', process_type: 'p.cap.pgexp',   contract: 'capital',
    name: 'PROGRAM_EXPENSE_TOPUP', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.cap.pgexp',
    debit: null, credit: null,
    human_name: 'Пополнение пула программных расходов ЦПП «Благорост»' },

  { code: 'o.cap.pgret', process_type: 'p.cap.pgexp',   contract: 'capital',
    name: 'PROGRAM_EXPENSE_RETURN', wallet_op: 'BURN', wallet_from: 'w.cap.pgexp', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Возврат неизрасходованных средств пула программных расходов ЦПП «Благорост»' },

  // expense — шасси расходов (оплата СЗ из кооперативного пула расходов)
  { code: 'o.exp.blgadv',  process_type: 'p.exp.expns', contract: 'expense',
    name: 'BLAGO_ADVANCE', wallet_op: 'TRANSFER', wallet_from: 'w.cap.pgexp', wallet_to: 'w.exp.adv',
    debit: 8, credit: 51,
    human_name: 'Выдача подотчётных из пула расходов ЦПП «Благорост»' },

  { code: 'o.exp.blgdir',  process_type: 'p.exp.expns', contract: 'expense',
    name: 'BLAGO_DIRECT', wallet_op: 'BURN', wallet_from: 'w.cap.pgexp', wallet_to: null,
    debit: 8, credit: 51,
    human_name: 'Прямая оплата из пула расходов ЦПП «Благорост»' },

  { code: 'o.exp.advrpt',  process_type: 'p.exp.expns', contract: 'expense',
    name: 'ADVANCE_REPORT', wallet_op: 'BURN', wallet_from: 'w.exp.adv', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Закрытие подотчёта пайщика по отчёту' },

  { code: 'o.exp.advret',  process_type: 'p.exp.expns', contract: 'expense',
    name: 'ADVANCE_RETURN', wallet_op: 'TRANSFER', wallet_from: 'w.exp.adv', wallet_to: 'w.cap.pgexp',
    debit: 51, credit: 8,
    human_name: 'Возврат неиспользованного подотчёта в пул расходов' },

  { code: 'o.exp.over',    process_type: 'p.exp.expns', contract: 'expense',
    name: 'OVERSPEND', wallet_op: 'TRANSFER', wallet_from: 'w.cap.pgexp', wallet_to: 'w.exp.adv',
    debit: 8, credit: 51,
    human_name: 'Доплата сверх подотчёта при перерасходе' },

  // marketplace — паевая модель «Стола заказов» (компонент 68, решение
  // 06.09.2026; синхронно с operations.hpp `OPERATION_REGISTRY`, namespace
  // operations::marketplace). Тело заказа и обеспечительная часть паевого
  // взноса от заказа до выдачи остаются паевыми на счёте 80; членским взносом
  // обеспечительная часть становится только при списании по условиям ЦПП
  // (o.mkt.charge + o.brn.common, Дт 80 / Кт 86; задача 99D-18).
  { code: 'o.mkt.conv',    process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'TRANSLATE_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.mkt.share',
    debit: null, credit: null,
    human_name: 'Трансляция паевого взноса из Цифрового кошелька в Стол заказов по заявлению' },

  // Историческая: с задачи 99D-18 контракт её не проводит — с главного паевого
  // средства приходят только трансляцией по заявлению (o.mkt.conv). Строка
  // оставлена для журнала прежних заказов.
  { code: 'o.mkt.lock',    process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'LOCK_ORDER',     wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.mkt.order',
    debit: null, credit: null,
    human_name: 'Резервирование паевого взноса под заказ' },

  // Тело любого заказа и доплата по факту берутся только со свободного паевого
  // «Стола заказов»: на него возвращаются паевые средства при отменах и
  // возвратах и транслируется недостающее по заявлению 1110 (задача 99D-18).
  { code: 'o.mkt.lockp',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'LOCK_FROM_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.share', wallet_to: 'w.mkt.order',
    debit: null, credit: null,
    human_name: 'Резервирование паевого взноса под стоимость имущества заказа' },

  // Возврат резерва (отмена / недовыдача): средства остаются паевыми и
  // остаются в программе на свободном паевом «Стола заказов».
  { code: 'o.mkt.unlock',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'UNLOCK_ORDER',   wallet_op: 'TRANSFER', wallet_from: 'w.mkt.order', wallet_to: 'w.mkt.share',
    debit: null, credit: null,
    human_name: 'Возврат резерва на свободный паевой «Стола заказов»' },

  // Удержание 50% тела при отказе пайщика от получения после акцепта
  // поставщиком: остаётся паевым на кошельке к списанию до списания в
  // членский взнос по условиям ЦПП (задача 99D-18).
  { code: 'o.mkt.penal',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'REFUSAL_PENALTY', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.order', wallet_to: 'w.mkt.due',
    debit: null, credit: null,
    human_name: 'Удержание части стоимости заказа при отказе пайщика от получения после акцепта поставщиком' },

  // Закупка через счёт расчётов с разными дебиторами и кредиторами (76;
  // решение владельца 08.09.2026 — счёт 60 из плана снят).
  // Обязательство перед поставщиком зеркалится кошельком к оплате по поставщику
  // (задача 99D-16): приёмка пополняет, выплата и зачёт удержанного долга гасят.
  { code: 'o.mkt.purch',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'PURCHASE_FROM_SUPPLIER', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.topay',
    debit: 10, credit: 76,
    human_name: 'Приёмка имущества кооперативом по АПП приёмки' },

  { code: 'o.mkt.payout',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'PAY_SUPPLIER',   wallet_op: 'BURN', wallet_from: 'w.mkt.topay', wallet_to: null,
    debit: 76, credit: 51,
    human_name: 'Оплата поставщику с расчётного счёта по подтверждению кассира' },

  { code: 'o.mkt.offset',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'OFFSET_PAYABLE', wallet_op: 'BURN', wallet_from: 'w.mkt.topay', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Зачёт удержанного долга поставщика против суммы к оплате' },

  // Возврат паевого взноса имуществом по акту выдачи (закрывающая подпись
  // председателя участка, issueact2).
  { code: 'o.mkt.consum',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'CONSUME_BY_MEMBER', wallet_op: 'BURN', wallet_from: 'w.mkt.order', wallet_to: null,
    debit: 80, credit: 10,
    human_name: 'Возврат паевого взноса имуществом по акту выдачи' },

  // Гарантийный возврат по решению совета — compensating forward к o.mkt.consum:
  // восстановление паевого на свободном паевом «Стола заказов» и имущества на складе.
  { code: 'o.mkt.return',  process_type: 'p.mkt.return',  contract: 'marketplace',
    name: 'RETURN_BY_MEMBER', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.share',
    debit: 10, credit: 80,
    human_name: 'Отмена сделки по гарантийному возврату с возвратом имущества на склад и восстановлением паевого взноса' },

  // Порча запаса выбывает в прочие расходы тем же путём, что уценка
  // (решение владельца 10.09.2026): счёт 86 двигают только операции с
  // кошельками, закрытие 91 — отдельное решение.
  { code: 'o.mkt.wroff',   process_type: 'p.mkt.wroff',   contract: 'marketplace',
    name: 'WRITE_OFF_PERISHABLE', wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 91, credit: 10,
    human_name: 'Утилизация скоропорта' },

  // Уценка при выдаче из остатка кооператива: разница цены прибытия и факта
  // выбывает со склада в прочие расходы.
  { code: 'o.mkt.loss',    process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'MARKDOWN_LOSS',  wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 91, credit: 10,
    human_name: 'Уценка имущества при выдаче со склада кооператива' },

  // Обеспечительная часть паевого взноса под заказ — со свободного паевого
  // «Стола заказов» на кошелёк пайщика под заказы (createorder, stockorder,
  // доплата по факту на issueact2; решение владельца 05.11.2026).
  { code: 'o.mkt.fee',     process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'SECURE_PART_LOCK', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.share', wallet_to: 'w.mkt.secure',
    debit: null, credit: null,
    human_name: 'Резервирование обеспечительной части паевого взноса под заказ' },

  // Возврат неиспользованной обеспечительной части на свободный паевой:
  // отмена — полностью, недовыдача — пропорционально факту, отказ — половина.
  { code: 'o.mkt.refund',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'SECURE_PART_REFUND', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.secure', wallet_to: 'w.mkt.share',
    debit: null, credit: null,
    human_name: 'Возврат обеспечительной части на свободный паевой «Стола заказов»' },

  // Обеспечительная часть к списанию: факт выданного заказа (issueact2) и
  // удержанная половина при отказе.
  { code: 'o.mkt.todue',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'SECURE_TO_DUE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.secure', wallet_to: 'w.mkt.due',
    debit: null, credit: null,
    human_name: 'Перевод обеспечительной части паевого взноса по выданному заказу' },

  // Списание по итогу периода — первая нога chargeperiod; проводку Дт 80 / Кт 86
  // делает вторая нога o.brn.common в той же транзакции. Нитка — строка
  // счётчика пайщика за период (p.mkt.due, задача 99D-33), не заказ.
  { code: 'o.mkt.charge',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'CHARGE_DUE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.due', wallet_to: 'w.mkt.fee',
    debit: 80, credit: 86,
    human_name: 'Списание обеспечительной части паевого взноса в членский взнос по условиям ЦПП' },

  // Гарантийный возврат: обеспечительная часть за возвращённое — с кошелька к
  // списанию на свободный паевой.
  { code: 'o.mkt.undue',   process_type: 'p.mkt.return',  contract: 'marketplace',
    name: 'DUE_TO_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.due', wallet_to: 'w.mkt.share',
    debit: null, credit: null,
    human_name: 'Возврат обеспечительной части при гарантийном возврате имущества' },

  // Консолидация свободного паевого «Стола заказов» в общий паевой при выходе
  // пайщика из кооператива (зовёт registrator). Действия пайщика в Столе
  // заказов нет: паевой остаток живёт в программе и идёт на следующие заказы.
  { code: 'o.mkt.recall',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'RECALL_SHARE',   wallet_op: 'TRANSFER', wallet_from: 'w.mkt.share', wallet_to: 'w.wal.share',
    debit: null, credit: null,
    human_name: 'Консолидация свободного паевого «Стола заказов» при выходе из кооператива' },

  // Обеспечительная часть к списанию при выходе пайщика по условиям ЦПП
  // списывается немедленно: транзитом в пул и той же транзакцией — в общий
  // кошелёк участка пайщика (o.brn.common, Дт 80 / Кт 86; без участка
  // остаётся в пуле). Решение владельца 31.10.2026, задача 99D-18.
  { code: 'o.mkt.exfee',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'EXIT_DUE_TO_POOL', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.due', wallet_to: 'w.mkt.fee',
    debit: 80, credit: 86,
    human_name: 'Списание обеспечительной части в членский взнос при выходе пайщика из кооператива' },

  // Списание по итогу периода участка (задачи 99D-21, 99D-33): o.mkt.charge на
  // сумму участку + фонды + инициатору + фонду социального обеспечения, затем
  // ноги из пула — o.brn.common, o.fnd.*, o.mkt.repay, o.mkt.social; остаток
  // пайщику — o.mkt.retdue. Нитка p.mkt.due.
  { code: 'o.mkt.initr',   process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'INITIATOR_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.mkt.invest',
    debit: 86, credit: 80,
    human_name: 'Вознаграждение инициатора кооперативного участка из экономии месяца' },

  { code: 'o.mkt.retdue',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'RETURN_DUE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.due', wallet_to: 'w.mkt.share',
    debit: null, credit: null,
    human_name: 'Возврат части обеспечительной части паевого взноса по итогу месяца участка' },

  // p.mkt.invest — инвестиционный этап участка (задача 99D-27). Паевой взнос
  // инициатора на 80 не меняется; имущество Дт 10 / Кт 80; возмещение из
  // экономии — Дт 80 / Кт 86 на кошелёк возмещения участка.
  { code: 'o.mkt.inv',     process_type: 'p.mkt.invest',  contract: 'marketplace',
    name: 'INVEST_MONEY', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.mkt.invest',
    debit: null, credit: null,
    human_name: 'Трансляция паевого взноса в договор участия в хозяйственной деятельности' },

  { code: 'o.mkt.iprop',   process_type: 'p.mkt.invest',  contract: 'marketplace',
    name: 'INVEST_PROPERTY', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.invest',
    debit: 10, credit: 80,
    human_name: 'Приём имущества паевым взносом в кооперативный участок' },

  { code: 'o.mkt.ipool',   process_type: 'p.mkt.invest',  contract: 'marketplace',
    name: 'INVEST_POOL_FUND', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.ipool',
    debit: null, credit: null,
    human_name: 'Выделение средств инициаторов под расход кооперативного участка' },

  { code: 'o.mkt.iunpl',   process_type: 'p.mkt.invest',  contract: 'marketplace',
    name: 'INVEST_POOL_UNFUND', wallet_op: 'BURN', wallet_from: 'w.mkt.ipool', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Возврат невыделенных средств инициаторов из пула' },

  { code: 'o.mkt.repay',   process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'INVEST_REPAY', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.mkt.repay',
    debit: null, credit: null,
    human_name: 'Возмещение паевых взносов инициаторов из экономии месяца участка' },

  // Вторые 38,2 % экономии месяца участка — в фонд социально-экономического
  // взаимодействия и социального обеспечения по участку (решение владельца 16.11.2026).
  { code: 'o.mkt.social',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'SOCIAL_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.fnd.social',
    debit: null, credit: null,
    human_name: 'Отчисление в фонд социально-экономического взаимодействия и социального обеспечения из экономии месяца участка' },

  { code: 'o.mkt.rpsurp',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'INVEST_REPAY_SURPLUS', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.repay', wallet_to: 'w.brn.common',
    debit: null, credit: null,
    human_name: 'Перевод переплаты возмещения паевых взносов на общий кошелёк участка' },

  // Погашение 26 (решение владельца 09.11.2026, бухгалтер подтвердила
  // 10.11.2026): доля денег в возмещении гасит расходы и помощь участка,
  // оплаченные деньгами инициаторов; имущество остаётся на 10.
  { code: 'o.mkt.icover',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'INVEST_COST_COVER', wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 86, credit: 26,
    human_name: 'Погашение расходов участка из средств инициаторов членскими взносами' },

  { code: 'o.mkt.iuncov',  process_type: 'p.mkt.due',     contract: 'marketplace',
    name: 'INVEST_COST_UNCOVER', wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 26, credit: 86,
    human_name: 'Сторно погашения расходов участка на переплату возмещения, переведённую участку' },

  { code: 'o.mkt.iback',   process_type: 'p.mkt.icomp',   contract: 'marketplace',
    name: 'INVEST_BACK', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.invest', wallet_to: 'w.wal.share',
    debit: null, credit: null,
    human_name: 'Трансляция паевого взноса из договора участия в главный паевой кошелёк' },

  { code: 'o.mkt.iexit',   process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'INVEST_EXIT', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.invest', wallet_to: 'w.wal.share',
    debit: null, credit: null,
    human_name: 'Перенос паевого взноса инициатора на главный паевой при выходе из кооператива' },

  // Расходы и материальная помощь участка из средств инициаторов (задача
  // 99D-28): счёт 26 «Общехозяйственные расходы» (решение владельца
  // 09.11.2026, бухгалтер подтвердила 10.11.2026), без транзита через фонд.
  { code: 'o.mkt.iadv',    process_type: 'p.exp.expns',   contract: 'expense',
    name: 'INVEST_EXPENSE_ADVANCE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.ipool', wallet_to: 'w.exp.adv',
    debit: 26, credit: 51,
    human_name: 'Выдача аванса под отчёт по расходу участка из средств инициаторов' },

  { code: 'o.mkt.idir',    process_type: 'p.exp.expns',   contract: 'expense',
    name: 'INVEST_EXPENSE_DIRECT', wallet_op: 'BURN', wallet_from: 'w.mkt.ipool', wallet_to: null,
    debit: 26, credit: 51,
    human_name: 'Оплата расхода участка из средств инициаторов по реквизитам' },

  { code: 'o.mkt.irpt',    process_type: 'p.exp.expns',   contract: 'expense',
    name: 'INVEST_EXPENSE_REPORT', wallet_op: 'BURN', wallet_from: 'w.exp.adv', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Закрытие подотчёта по расходу участка из средств инициаторов' },

  { code: 'o.mkt.iret',    process_type: 'p.exp.expns',   contract: 'expense',
    name: 'INVEST_EXPENSE_RETURN', wallet_op: 'TRANSFER', wallet_from: 'w.exp.adv', wallet_to: 'w.mkt.ipool',
    debit: 51, credit: 26,
    human_name: 'Возврат неиспользованного аванса в средства инициаторов участка' },

  { code: 'o.mkt.iovr',    process_type: 'p.exp.expns',   contract: 'expense',
    name: 'INVEST_EXPENSE_OVERSPEND', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.ipool', wallet_to: 'w.exp.adv',
    debit: 26, credit: 51,
    human_name: 'Доплата сверх аванса по расходу участка из средств инициаторов' },

  { code: 'o.mkt.iaid',    process_type: 'p.brn.aid',     contract: 'branch',
    name: 'INVEST_AID', wallet_op: 'BURN', wallet_from: 'w.mkt.ipool', wallet_to: null,
    debit: 26, credit: 51,
    human_name: 'Выплата материальной помощи из средств инициаторов участка' },

  { code: 'o.mkt.iaidtx',  process_type: 'p.brn.aid',     contract: 'branch',
    name: 'INVEST_AID_TAX', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.ipool', wallet_to: 'w.sov.ndfl',
    debit: 26, credit: 68,
    human_name: 'Удержание налога из материальной помощи, выплаченной из средств инициаторов' },

  // p.mkt.claim — гарантийная претензия поставщику (99D-13)
  { code: 'o.mkt.claim',   process_type: 'p.mkt.claim',   contract: 'marketplace',
    name: 'CLAIM_SUPPLIER', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.claim',
    debit: null, credit: null,
    human_name: 'Предъявление поставщику гарантийной претензии после отмены сделки советом' },

  { code: 'o.mkt.admit',   process_type: 'p.mkt.claim',   contract: 'marketplace',
    name: 'ADMIT_CLAIM',    wallet_op: 'TRANSFER', wallet_from: 'w.mkt.claim', wallet_to: 'w.mkt.debt',
    debit: 76, credit: 91,
    human_name: 'Признание поставщиком претензии и постановка долга к удержанию из выплат' },

  { code: 'o.mkt.deduct',  process_type: 'p.mkt.supply',  contract: 'marketplace',
    name: 'DEDUCT_DEBT',    wallet_op: 'BURN', wallet_from: 'w.mkt.debt', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Удержание гарантийного долга поставщика из выплаты' },

  // edubridge — ЦПП «Образование» (приложение «Образовательный мост»).
  // Членский взнос за доступ к курсу вносится только конвертацией паевого по
  // Заявлению (зеркало o.mkt.conv); РИД преподавателя принимается в паевой
  // фонд по решению совета и акту (эталон — o.cap.import, Dr 04 / Cr 80).
  { code: 'o.edu.conv',    process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'CONVERT_TO_EDU_MEMBER', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.edu.member',
    debit: 80, credit: 86,
    human_name: 'Конвертация паевого в членский взнос по ЦПП «Образование»' },

  { code: 'o.edu.fee',     process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'COLLECT_EDU_FEE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.member', wallet_to: 'w.edu.fund',
    debit: null, credit: null,
    human_name: 'Зачисление членского взноса за курс в фонд ЦПП «Образование»' },

  { code: 'o.edu.lock',    process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'LOCK_FEE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.fund', wallet_to: 'w.edu.escrow',
    debit: null, credit: null,
    human_name: 'Удержание членского взноса до конца гарантийного срока по ЦПП «Образование»' },

  { code: 'o.edu.unlock',  process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'UNLOCK_FEE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.escrow', wallet_to: 'w.edu.fund',
    debit: null, credit: null,
    human_name: 'Разблокировка членского взноса по ЦПП «Образование»' },

  { code: 'o.edu.allot',   process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'ALLOT_TEACHER_RESERVE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.fund', wallet_to: 'w.edu.teach',
    debit: null, credit: null,
    human_name: 'Резервирование выплат преподавателям из членского взноса по ЦПП «Образование»' },

  { code: 'o.edu.free',    process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'FREE_TEACHER_RESERVE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.teach', wallet_to: 'w.edu.fund',
    debit: null, credit: null,
    human_name: 'Высвобождение резерва выплат преподавателям в фонд ЦПП «Образование»' },

  { code: 'o.edu.refund',  process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'REFUND_FEE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.fund', wallet_to: 'w.edu.member',
    debit: null, credit: null,
    human_name: 'Возврат членского взноса по ЦПП «Образование»' },

  { code: 'o.edu.retshr',  process_type: 'p.edu.access',  contract: 'edubridge',
    name: 'RETURN_TO_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.member', wallet_to: 'w.wal.share',
    debit: 86, credit: 80,
    human_name: 'Возврат членского взноса ЦПП «Образование» в паевой' },

  { code: 'o.edu.expfnd',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.edu.fund', wallet_to: 'w.edu.expns',
    debit: null, credit: null,
    human_name: 'Выделение средств ЦПП «Образование» под расход' },

  { code: 'o.edu.expunf',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_UNFUND', wallet_op: 'TRANSFER', wallet_from: 'w.edu.expns', wallet_to: 'w.edu.fund',
    debit: null, credit: null,
    human_name: 'Возврат неизрасходованных средств в фонд ЦПП «Образование»' },

  // Транзит через фонд обеспечения хозяйственной деятельности (задача 99D-25):
  // расход выходит из кооператива только с кошелька фонда w.sov.expns.
  { code: 'o.edu.tofund',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_TO_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.edu.expns', wallet_to: 'w.sov.expns',
    debit: null, credit: null,
    human_name: 'Направление расхода ЦПП «Образование» в фонд обеспечения хозяйственной деятельности' },

  { code: 'o.edu.fmfund',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_FROM_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.edu.expns',
    debit: null, credit: null,
    human_name: 'Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов ЦПП «Образование»' },

  { code: 'o.edu.spend',   process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_SPEND', wallet_op: 'BURN', wallet_from: 'w.sov.expns', wallet_to: null,
    debit: 86, credit: 51,
    human_name: 'Прямая оплата расхода ЦПП «Образование» по реквизитам' },

  { code: 'o.edu.expadv',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_ADVANCE', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Выдача аванса под отчёт по расходу ЦПП «Образование»' },

  { code: 'o.edu.exprpt',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_REPORT', wallet_op: 'BURN', wallet_from: 'w.exp.adv', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Закрытие подотчёта по расходу ЦПП «Образование»' },

  { code: 'o.edu.expret',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_RETURN', wallet_op: 'TRANSFER', wallet_from: 'w.exp.adv', wallet_to: 'w.sov.expns',
    debit: 51, credit: 86,
    human_name: 'Возврат неиспользованного аванса по расходу ЦПП «Образование»' },

  { code: 'o.edu.expovr',  process_type: 'p.edu.spend',   contract: 'edubridge',
    name: 'EXPENSE_OVERSPEND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Доплата сверх аванса по расходу ЦПП «Образование»' },

  // Материалы занятия принимаются на ответственное хранение и числятся за
  // преподавателем весь гарантийный срок курса; паевым взносом они становятся
  // по заявлению и решению совета, рекламация закрывает хранение возвратом.
  { code: 'o.edu.hold',    process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'HOLD_EDU_RID', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.edu.hold',
    debit: 8, credit: 76,
    human_name: 'Приём материалов занятия на ответственное хранение по ЦПП «Образование»' },

  { code: 'o.edu.rid',     process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'ACCEPT_EDU_RID', wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 4, credit: 8,
    human_name: 'Приём результата интеллектуальной деятельности преподавателя в состав нематериальных активов' },

  { code: 'o.edu.ridshr',  process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'SETTLE_EDU_RID', wallet_op: 'TRANSFER', wallet_from: 'w.edu.hold', wallet_to: 'w.edu.share',
    debit: 76, credit: 80,
    human_name: 'Внесение преподавателем паевого взноса результатом интеллектуальной деятельности' },

  // Паевой взнос с кошелька программы преподаватель переводит в «Цифровой
  // Кошелёк» своим заявлением; возврат паевого взноса идёт уже оттуда.
  { code: 'o.edu.wthshr',  process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'WITHDRAW_EDU_SHARE', wallet_op: 'TRANSFER', wallet_from: 'w.edu.share', wallet_to: 'w.wal.share',
    debit: null, credit: null,
    human_name: 'Трансляция паевого взноса из ЦПП «Образование» в ЦПП «Цифровой Кошелёк»' },

  { code: 'o.edu.settle',  process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'SETTLE_TEACHER_RESERVE', wallet_op: 'BURN', wallet_from: 'w.edu.teach', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Расчёт с преподавателем за счёт резерва ЦПП «Образование»' },

  { code: 'o.edu.retrid',  process_type: 'p.edu.rid',     contract: 'edubridge',
    name: 'RELEASE_EDU_RID', wallet_op: 'BURN', wallet_from: 'w.edu.hold', wallet_to: null,
    debit: 76, credit: 8,
    human_name: 'Снятие материалов занятия с ответственного хранения' },

  // branch — экономика кооперативного участка (requirement b6)
  // Единственная точка, где обеспечительная часть паевого взноса «Стола
  // заказов» становится членским взносом участка (задача 99D-18).
  { code: 'o.brn.common',  process_type: 'p.brn.fees',    contract: 'branch',
    name: 'DISTRIBUTE_COMMON', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.brn.common',
    debit: null, credit: null,
    human_name: 'Зачисление членского взноса в общий кошелёк кооперативного участка' },

  // Сторно зачисления — точная инверсия o.brn.common. С задачи 99D-18 Стол
  // заказов её не вызывает: гарантийный возврат идёт до списания.
  { code: 'o.brn.retfee',  process_type: 'p.brn.fees',    contract: 'branch',
    name: 'RETURN_FEE_FROM_COMMON', wallet_op: 'TRANSFER', wallet_from: 'w.brn.common', wallet_to: 'w.mkt.fee',
    debit: null, credit: null,
    human_name: 'Возврат членского взноса из общего кошелька кооперативного участка' },

  // fund — фонды накопления кооператива (задачи 99D-19 и 99D-25). Вторая из трёх
  // ног списания обеспечительной части участка: по одной операции на каждый фонд
  // по его проценту, у каждого фонда свой кошелёк (кошелёк = субсчёт 86); делит
  // контракт fund (fund::accrue инлайн); имя нитки — процесса источника.
  { code: 'o.fnd.indiv',   process_type: 'p.fnd.accum',   contract: 'fund',
    name: 'ACCRUE_INDIVISIBLE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.fnd.indiv',
    debit: null, credit: null,
    human_name: 'Отчисление в неделимый фонд из членского взноса кооперативного участка' },

  { code: 'o.fnd.resrv',   process_type: 'p.fnd.accum',   contract: 'fund',
    name: 'ACCRUE_RESERVE', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.fnd.resrv',
    debit: null, credit: null,
    human_name: 'Отчисление в резервный фонд из членского взноса кооперативного участка' },

  { code: 'o.fnd.devel',   process_type: 'p.fnd.accum',   contract: 'fund',
    name: 'ACCRUE_DEVELOPMENT', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.fnd.devel',
    debit: null, credit: null,
    human_name: 'Отчисление в фонд развития кооперации из членского взноса кооперативного участка' },

  { code: 'o.brn.release', process_type: 'p.brn.fees',    contract: 'branch',
    name: 'RELEASE_FROM_COMMON', wallet_op: 'TRANSFER', wallet_from: 'w.brn.common', wallet_to: 'w.brn.pool',
    debit: null, credit: null,
    human_name: 'Изъятие из общего кошелька кооперативного участка на распределение' },

  { code: 'o.brn.person',  process_type: 'p.brn.fees',    contract: 'branch',
    name: 'DISTRIBUTE_PERSONAL', wallet_op: 'TRANSFER', wallet_from: 'w.brn.pool', wallet_to: 'w.brn.person',
    debit: null, credit: null,
    human_name: 'Распределение членского взноса доверенному кооперативного участка' },

  { code: 'o.brn.expfnd',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_FUND',   wallet_op: 'TRANSFER', wallet_from: 'w.brn.common', wallet_to: 'w.brn.expns',
    debit: null, credit: null,
    human_name: 'Выделение средств кооперативного участка под расход' },

  { code: 'o.brn.expunf',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_UNFUND', wallet_op: 'TRANSFER', wallet_from: 'w.brn.expns', wallet_to: 'w.brn.common',
    debit: null, credit: null,
    human_name: 'Возврат неизрасходованных средств в общий кошелёк кооперативного участка' },

  // Транзит через фонд обеспечения хозяйственной деятельности (задача 99D-25).
  { code: 'o.brn.tofund',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_TO_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.brn.expns', wallet_to: 'w.sov.expns',
    debit: null, credit: null,
    human_name: 'Направление расхода кооперативного участка в фонд обеспечения хозяйственной деятельности' },

  { code: 'o.brn.fmfund',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_FROM_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.brn.expns',
    debit: null, credit: null,
    human_name: 'Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов кооперативного участка' },

  { code: 'o.brn.spend',   process_type: 'p.brn.spend',   contract: 'branch',
    name: 'SPEND_COMMON',   wallet_op: 'BURN', wallet_from: 'w.sov.expns', wallet_to: null,
    debit: 86, credit: 51,
    human_name: 'Прямая оплата расхода кооперативного участка по реквизитам' },

  { code: 'o.brn.expadv',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_ADVANCE', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Выдача аванса под отчёт по расходу кооперативного участка' },

  { code: 'o.brn.exprpt',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_REPORT', wallet_op: 'BURN', wallet_from: 'w.exp.adv', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Закрытие подотчёта по расходу кооперативного участка' },

  { code: 'o.brn.expret',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_RETURN', wallet_op: 'TRANSFER', wallet_from: 'w.exp.adv', wallet_to: 'w.sov.expns',
    debit: 51, credit: 86,
    human_name: 'Возврат неиспользованного аванса по расходу кооперативного участка' },

  { code: 'o.brn.expovr',  process_type: 'p.brn.spend',   contract: 'branch',
    name: 'EXPENSE_OVERSPEND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Доплата сверх аванса по расходу кооперативного участка' },

  // Транзит материальной помощи через фонд социально-экономического взаимодействия и социального обеспечения (задача 99D-25):
  // разрез по получателю остаётся на w.brn.person, выплата идёт с кошелька фонда.
  // Материальная помощь движется по кошелькам, без блокировки (решение
  // владельца 08.11.2026): при подаче сумма переходит на кошелёк заявлений,
  // отказ совета её возвращает, выплата идёт с кошелька заявлений.
  { code: 'o.brn.aidreq',  process_type: 'p.brn.aid',     contract: 'branch',
    name: 'AID_REQUEST',    wallet_op: 'TRANSFER', wallet_from: 'w.brn.person', wallet_to: 'w.brn.aidreq',
    debit: null, credit: null,
    human_name: 'Перевод суммы заявления на материальную помощь на кошелёк заявлений' },

  { code: 'o.brn.aidret',  process_type: 'p.brn.aid',     contract: 'branch',
    name: 'AID_RETURN',     wallet_op: 'TRANSFER', wallet_from: 'w.brn.aidreq', wallet_to: 'w.brn.person',
    debit: null, credit: null,
    human_name: 'Возврат суммы заявления на материальную помощь после отказа совета' },

  { code: 'o.brn.aidfnd',  process_type: 'p.brn.aid',     contract: 'branch',
    name: 'AID_TO_FUND',    wallet_op: 'TRANSFER', wallet_from: 'w.brn.aidreq', wallet_to: 'w.fnd.mutual',
    debit: null, credit: null,
    human_name: 'Направление материальной помощи в фонд социально-экономического взаимодействия и социального обеспечения' },

  { code: 'o.brn.aid',     process_type: 'p.brn.aid',     contract: 'branch',
    name: 'FINANCIAL_AID',  wallet_op: 'BURN', wallet_from: 'w.fnd.mutual', wallet_to: null,
    debit: 86, credit: 51,
    human_name: 'Выплата материальной помощи доверенному кооперативного участка' },

  { code: 'o.brn.aidtax',  process_type: 'p.brn.aid',     contract: 'branch',
    name: 'FINANCIAL_AID_TAX', wallet_op: 'TRANSFER', wallet_from: 'w.brn.aidreq', wallet_to: 'w.sov.ndfl',
    debit: 86, credit: 68,
    human_name: 'Удержание налога на доходы физических лиц из материальной помощи' },

  // billing (Epic 12/13) — подписки облачного провайдера, леджер оператора
  { code: 'o.bil.fund',    process_type: 'p.bil.fund',    contract: 'billing',
    name: 'CONVERT',        wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.wal.bill',
    debit: 80, credit: 86,
    human_name: 'Трансляция паевого взноса в членский на биллинг-кошелёк пайщика' },

  { code: 'o.bil.pay',     process_type: 'p.bil.pay',     contract: 'billing',
    name: 'PAY',            wallet_op: 'TRANSFER', wallet_from: 'w.wal.bill', wallet_to: 'w.sov.infra',
    debit: null, credit: null,
    human_name: 'Оплата подписки за инфраструктуру членскими взносами пайщика' },

  { code: 'o.bil.axn',     process_type: 'p.bil.pay',     contract: 'billing',
    name: 'CONVERT_TO_AXON', wallet_op: 'TRANSFER', wallet_from: 'w.wal.bill', wallet_to: 'w.bil.axon',
    debit: null, credit: null,
    human_name: 'Конвертация членского взноса в AXON для оплаты инфраструктуры' },

  // intercoop — Федерация v4.0 (клиринг и взаимозачёт по рёбрам, задача 99D-3)
  { code: 'o.ico.fund',    process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'FUND_CLEARING',  wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.wal.share',
    debit: 76, credit: 80,
    human_name: 'Финансирование паевого кошелька кооператива-партнёра в пределах клирингового лимита' },

  { code: 'o.ico.debt',    process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'TRACK_DEBT',     wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.ico.clear',
    debit: null, credit: null,
    human_name: 'Учёт клирингового обязательства кооператива-партнёра по федеративному ребру' },

  { code: 'o.ico.offset',  process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'OFFSET',         wallet_op: 'BURN', wallet_from: 'w.ico.clear', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Зачёт встречных обязательств по федеративному акту сверки' },

  { code: 'o.ico.settle',  process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'SETTLE',         wallet_op: 'BURN', wallet_from: 'w.ico.clear', wallet_to: null,
    debit: 51, credit: 76,
    human_name: 'Погашение клирингового сальдо поступлением на расчётный счёт' },

  { code: 'o.ico.pay',     process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'SETTLE_PAY',     wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 76, credit: 51,
    human_name: 'Погашение исходящего клирингового сальдо банковским платежом' },

  { code: 'o.ico.recv',    process_type: 'p.ico.clear',   contract: 'intercoop',
    name: 'SETTLE_RECV',    wallet_op: 'NONE', wallet_from: null, wallet_to: null,
    debit: 51, credit: 76,
    human_name: 'Погашение входящего клирингового сальдо банковским поступлением' },

  // soviet
  { code: 'o.sov.axncnv', process_type: 'p.sov.axncnv', contract: 'soviet', name: 'CONVERT_AXN', wallet_op: 'TRANSFER', wallet_from: 'w.wal.share', wallet_to: 'w.sov.delgte', debit: 80, credit: 86, human_name: 'Трансляция паевого в членский взнос инфраструктуры' },

  { code: 'o.sov.taxpay',  process_type: 'p.sov.tax',     contract: 'soviet',
    name: 'TAX_PAYMENT',    wallet_op: 'BURN', wallet_from: 'w.sov.ndfl', wallet_to: null,
    debit: 68, credit: 51,
    human_name: 'Перечисление удержанного налога на доходы физических лиц в бюджет' },

  // Расходы кооператива — пул w.sov.budget, выплата транзитом через фонд
  // обеспечения хозяйственной деятельности w.sov.expns (99D-25, 99D-26).
  { code: 'o.sov.tofund',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_TO_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.budget', wallet_to: 'w.sov.expns',
    debit: null, credit: null,
    human_name: 'Направление расхода кооператива в фонд обеспечения хозяйственной деятельности' },

  { code: 'o.sov.fmfund',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_FROM_FUND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.sov.budget',
    debit: null, credit: null,
    human_name: 'Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов кооператива' },

  { code: 'o.sov.spend',   process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_SPEND',  wallet_op: 'BURN', wallet_from: 'w.sov.expns', wallet_to: null,
    debit: 86, credit: 51,
    human_name: 'Прямая оплата расхода кооператива по реквизитам' },

  { code: 'o.sov.expadv',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_ADVANCE', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Выдача аванса под отчёт по расходу кооператива' },

  { code: 'o.sov.exprpt',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_REPORT', wallet_op: 'BURN', wallet_from: 'w.exp.adv', wallet_to: null,
    debit: null, credit: null,
    human_name: 'Закрытие подотчёта по расходу кооператива' },

  { code: 'o.sov.expret',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_RETURN', wallet_op: 'TRANSFER', wallet_from: 'w.exp.adv', wallet_to: 'w.sov.expns',
    debit: 51, credit: 86,
    human_name: 'Возврат неиспользованного аванса по расходу кооператива' },

  { code: 'o.sov.expovr',  process_type: 'p.sov.spend',   contract: 'soviet',
    name: 'EXPENSE_OVERSPEND', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.exp.adv',
    debit: 86, credit: 51,
    human_name: 'Доплата сверх аванса по расходу кооператива' },

  // migration
  { code: 'o.mig.minshr', process_type: 'p.mig.trans', contract: 'migration', name: 'MIN_SHARE', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.reg.minshr', debit: 51, credit: 80, human_name: 'Перенос минимальных паевых взносов из прежнего учёта' },

  { code: 'o.mig.share', process_type: 'p.mig.trans', contract: 'migration', name: 'SHARE', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.wal.share', debit: 51, credit: 80, human_name: 'Перенос остатка паевых взносов деньгами из прежнего учёта' },

  { code: 'o.mig.entry', process_type: 'p.mig.trans', contract: 'migration', name: 'ENTRY', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.reg.entry', debit: 51, credit: 86, human_name: 'Перенос вступительных взносов из прежнего учёта' },

  // Обеспечительная часть невыданных заказов — из общего пула на кошелёк пайщика под заказы (разовый перенос из marketplace::migrate, 05.11.2026).
  { code: 'o.mig.mktsec', process_type: 'p.mig.trans', contract: 'migration', name: 'SECURE_ORDER', wallet_op: 'TRANSFER', wallet_from: 'w.mkt.fee', wallet_to: 'w.mkt.secure', debit: 86, credit: 80, human_name: 'Перенос обеспечительной части невыданных заказов на кошелёк пайщика' },
  { code: 'o.mig.topay', process_type: 'p.mig.trans', contract: 'migration', name: 'SUPPLIER_PAYABLE', wallet_op: 'ISSUE', wallet_from: null, wallet_to: 'w.mkt.topay', debit: null, credit: null, human_name: 'Перенос открытых обязательств перед поставщиками на кошелёк к оплате' },
  // Хозяйственные расходы до цифрового учёта: остаток миграции 10.05.2026 переносится с кошелька фонда на нерасходуемый учётный кошелёк без проводки (99D-26).
  { code: 'o.mig.spent', process_type: 'p.mig.trans', contract: 'migration', name: 'SPENT', wallet_op: 'TRANSFER', wallet_from: 'w.sov.expns', wallet_to: 'w.sov.expusd', debit: null, credit: null, human_name: 'Хозяйственные расходы, произведённые до цифрового учёта' },

  // adjustment (ручные корректировки председателя — динамические параметры,
  // не идут через ledger2::apply; см. operations.hpp `OPERATION_ADJUSTMENT_REGISTRY`).
  { code: 'o.adj.walmove', process_type: 'p.adj.fix', contract: 'ledger2', name: 'WALMOVE', wallet_op: null, wallet_from: null, wallet_to: null, debit: null, credit: null, human_name: 'Перевод между кошельками', kind: 'adjustment' },

  { code: 'o.adj.rev', process_type: 'p.adj.fix', contract: 'ledger2', name: 'REVERSAL', wallet_op: null, wallet_from: null, wallet_to: null, debit: null, credit: null, human_name: 'Откат операции', kind: 'adjustment' },
] as const

const opByCode = new Map<string, OperationMeta>(
  LEDGER2_OPERATION_REGISTRY.map(o => [o.code, o]),
)

export function getOperationMeta(code: string | null | undefined): OperationMeta | undefined {
  if (!code)
    return undefined
  return opByCode.get(code)
}

export function getOperationProcessType(code: string | null | undefined): string | undefined {
  return getOperationMeta(code)?.process_type
}

export function getOperationHumanName(code: string | null | undefined): string | undefined {
  return getOperationMeta(code)?.human_name
}

/**
 * Корректировка председателя (`o.adj.*`) — операция с динамическими параметрами,
 * вызываемая отдельными actions ledger2::walmove / ledger2::revert. UI использует
 * это для фильтра «Только корректировки» и для запрета обычных путей.
 */
export function isAdjustmentOperation(code: string | null | undefined): boolean {
  return !!code && code.startsWith('o.adj.')
}
