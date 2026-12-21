/**
 * @brief Callback шасси расходов — расход участка завершён
 * (requirement b6 «Экономика КУ»; процесс p.brn.spend).
 *
 * Приходит inline-вызовом из шасси на терминальном переходе служебной
 * записки: совет отклонил расход либо расход закрыт после отчёта. Всё, что
 * из выделенных средств не было потрачено, возвращается в общий кошелёк
 * участка (o.brn.expunf) и снова становится доступным распределению:
 *  - отклонение — возвращается вся сумма (оплат до отклонения быть не может);
 *  - закрытие — возвращается разница между выделенным и фактически
 *    потраченным (в том числе после возврата пайщиком остатка аванса).
 *
 * Расход завершён — запись участка стирается из RAM, история движений
 * остаётся в журнале действий.
 *
 * Guards:
 *  - require_auth(_expense) — вызывает только шасси расходов;
 *  - расход найден по идентификатору записки;
 *  - потрачено не больше, чем было выделено.
 *
 * @ingroup public_branch_actions
 */
[[eosio::action]] void branch::onexpdone(eosio::name coopname,
                                          eosio::checksum256 expense_hash,
                                          uint8_t status,
                                          eosio::asset total_actual,
                                          std::vector<char> data) {
  require_auth(_expense);

  branch_expenses_index expenses(_branch, coopname.value);
  auto byhash = expenses.get_index<"byhash"_n>();
  auto it = byhash.find(expense_hash);
  eosio::check(it != byhash.end(),
               "BRANCH_EXPENSE_NOT_FOUND: Расход кооперативного участка не найден по идентификатору служебной записки");

  const bool closed   = status == static_cast<uint8_t>(ExpenseDomain::ProposalStatus::CLOSED);
  const bool declined = status == static_cast<uint8_t>(ExpenseDomain::ProposalStatus::DECLINED);
  eosio::check(closed || declined,
               "BRANCH_EXPENSE_STATUS_INVALID: Завершение расхода участка принимается только закрытым либо отклонённым");
  eosio::check(!declined || total_actual.amount == 0,
               "BRANCH_EXPENSE_DECLINED_WITH_PAYMENTS: Отклонённый расход участка не может иметь фактических оплат");

  eosio::check(total_actual.symbol == it->amount.symbol,
               "BRANCH_EXPENSE_SYMBOL_MISMATCH: Некорректный символ валюты в сумме фактического расхода");
  eosio::check(total_actual.amount >= 0 && total_actual.amount <= it->amount.amount,
               "BRANCH_EXPENSE_ACTUAL_EXCEEDS_ALLOCATED: Фактический расход превышает выделенные участком средства");

  const eosio::asset unspent = it->amount - total_actual;
  const bool from_investors = it->source.has_value() &&
                              it->source.value() == ledger2_wallets::MARKETPLACE_INVEST_POOL;
  if (from_investors) {
    // Расход из средств инициаторов (задача 99D-28): оплаченное входит в базу
    // возврата их вложений, неизрасходованное снова свободно.
    if (total_actual.amount > 0)
      MarketInvest::spent_pool(_branch, coopname, it->braname, total_actual, expense_hash);
    if (unspent.amount > 0)
      MarketInvest::unfund_pool(_branch, coopname, it->braname, unspent, expense_hash);
  } else if (unspent.amount > 0) {
    Ledger2::apply(_branch, coopname,
                   operations::branch::EXPENSE_UNFUND,
                   processes::branch::SPEND,
                   unspent, it->braname, expense_hash,
                   "Возврат неизрасходованных средств в общий кошелёк кооперативного участка");
  }

  byhash.erase(it);
}
