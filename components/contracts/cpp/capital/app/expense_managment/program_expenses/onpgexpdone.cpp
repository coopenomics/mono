/**
 * @brief Callback от шасси expense на финализацию program-расхода (C28-120).
 *
 * Шасси expense шлёт его inline (authority — _expense@active) когда закончило
 * flow (closeexp или declexp). Неизрасходованные средства (остаток при закрытии
 * либо весь резерв при отклонении) автоматически возвращаются в общий инвест-пул
 * (`global_available_invest_pool`) с соответствующим BURN кошелька `w.cap.pgexp`
 * (`o.cap.pgret`), чтобы деньги не зависали в скрытом пуле расходов.
 *
 *   status == ExpenseDomain::ProposalStatus::CLOSED (4):
 *     total_actual <= reserved → consume(total_actual) + возврат остатка в инвест-пул;
 *     total_actual >  reserved (legacy fallback) → consume(reserved) + добор превышения.
 *   status == ExpenseDomain::ProposalStatus::DECLINED (5):
 *     возврат всего reserved в инвест-пул; decline возможен только до оплат (total_actual == 0).
 *
 * @param coopname     Кооператив
 * @param expense_hash Хеш расхода (ключ в progexpenses)
 * @param status       ExpenseDomain::ProposalStatus
 * @param total_actual Фактически потраченная сумма
 * @param data         Произвольный payload от инициатора (не используется на MVP)
 *
 * @ingroup public_actions
 * @ingroup public_capital_actions
 *
 * @note Авторизация требуется от @p _expense — inline-callback шасси.
 */
void capital::onpgexpdone(name coopname, checksum256 expense_hash, uint8_t status,
                          eosio::asset total_actual, std::vector<char> data) {
  require_auth(_expense);

  auto pgexp = Capital::Expenses::get_program_expense_or_fail(coopname, expense_hash);
  const auto reserved = pgexp.amount;

  if (status == static_cast<uint8_t>(ExpenseDomain::ProposalStatus::CLOSED)) {
    eosio::check(total_actual.symbol == reserved.symbol,
                 "CAPITAL_PGEXP_SYMBOL_MISMATCH: Символ total_actual не совпадает с зарезервированной суммой");
    eosio::check(total_actual.amount >= 0,
                 "CAPITAL_PGEXP_AMOUNT_NEGATIVE: total_actual не может быть отрицательным");

    if (total_actual.amount <= reserved.amount) {
      if (total_actual.amount > 0) {
        Capital::State::consume_program_expense(coopname, total_actual);
      }
      const asset leftover = reserved - total_actual;
      if (leftover.amount > 0) {
        Capital::State::return_program_expense_to_invest_pool(coopname, leftover);
        Ledger2::apply(_capital, coopname, operations::capital::PROGRAM_EXPENSE_RETURN,
                       processes::capital::PGEXP, leftover, name{}, expense_hash,
                       "Возврат неизрасходованных средств пула программных расходов в инвест-пул");
      }
    } else {
      // Fallback для заявок с перерасходом до обновления контракта:
      // резерв списываем полностью, превышение добираем из пула / инвест-пула.
      Capital::State::consume_program_expense(coopname, reserved);
      const asset excess = total_actual - reserved;
      Capital::State::cover_program_expense_excess(coopname, excess);
    }
  } else if (status == static_cast<uint8_t>(ExpenseDomain::ProposalStatus::DECLINED)) {
    // Шасси отклоняет СЗ только до первой оплаты — весь резерв возвращается в инвест-пул.
    eosio::check(total_actual.amount == 0,
                 "CAPITAL_PGEXP_DECLINED_NONZERO: DECLINED с ненулевым total_actual — нарушение инварианта шасси");
    Capital::State::return_program_expense_to_invest_pool(coopname, reserved);
    Ledger2::apply(_capital, coopname, operations::capital::PROGRAM_EXPENSE_RETURN,
                   processes::capital::PGEXP, reserved, name{}, expense_hash,
                   "Возврат зарезервированных средств отклонённого программного расхода в инвест-пул");
  } else {
    eosio::check(false,
                 "CAPITAL_PGEXP_STATUS_INVALID: onpgexpdone принимает только статусы CLOSED либо DECLINED");
  }

  Capital::Expenses::delete_program_expense(coopname, pgexp.id);
}
