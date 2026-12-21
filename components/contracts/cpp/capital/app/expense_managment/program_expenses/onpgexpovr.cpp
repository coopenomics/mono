/**
 * @brief Callback от шасси expense на добор средств при перерасходе program-расхода (C28-120).
 *
 * Вызывается inline из `expense::overspendexp` ДО списания доплаты из `w.cap.pgexp`.
 * Если требуемая сумма по заявке (сумма фактических оплаченных и плановых неоплаченных
 * позиций) превышает зарезервированную сумму заявки `pgexp.amount`, capital добирает
 * разницу из свободного пула расходов, а при нехватке — из `global_available_invest_pool`
 * с пополнением кошелька `w.cap.pgexp` (`o.cap.pgtop`).
 *
 * @param coopname       Кооператив
 * @param expense_hash   Хеш расхода (ключ в progexpenses)
 * @param required_total Требуемый резерв заявки после доплаты перерасхода
 *
 * @ingroup public_actions
 * @ingroup public_capital_actions
 *
 * @note Авторизация требуется от @p _expense — inline-callback шасси.
 */
void capital::onpgexpovr(name coopname, checksum256 expense_hash, eosio::asset required_total) {
  require_auth(_expense);

  auto pgexp = Capital::Expenses::get_program_expense_or_fail(coopname, expense_hash);
  eosio::check(required_total.is_valid() && required_total.amount > 0,
               "CAPITAL_PGEXP_OVERRUN_AMOUNT_INVALID: Требуемая сумма резерва должна быть положительной");
  eosio::check(required_total.symbol == pgexp.amount.symbol,
               "CAPITAL_PGEXP_SYMBOL_MISMATCH: Символ требуемой суммы не совпадает с резервом заявки");

  if (required_total.amount <= pgexp.amount.amount) {
    return;
  }

  const asset deficit = required_total - pgexp.amount;
  const asset need_from_invest = Capital::State::reserve_program_expense_overrun(coopname, deficit);
  Capital::Expenses::increase_program_expense_amount(coopname, pgexp.id, deficit);

  if (need_from_invest.amount > 0) {
    Ledger2::apply(_capital, coopname, operations::capital::PROGRAM_EXPENSE_TOPUP,
                   processes::capital::PGEXP, need_from_invest, name{}, expense_hash,
                   "Пополнение пула программных расходов из инвест-пула под перерасход");
  }
}
