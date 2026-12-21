/**
 * @brief Callback шасси расходов — добор средств участка под перерасход (C28-120).
 *
 * Вызывается inline из `expense::overspendexp` ДО списания доплаты из пула
 * (`w.brn.expns` или `w.mkt.ipool`). Если требуемая сумма по служебной записке
 * (сумма фактических оплаченных и плановых неоплаченных позиций) превышает уже
 * выделенный под эту записку объём `it->amount`, участок добирает разницу строго
 * из свободных средств этого же кооперативного участка и из того же источника,
 * откуда финансировалась записка (общий кошелёк `w.brn.common` либо пул
 * инициаторов `w.mkt.ipool`). Тратить средства других участков невозможно на
 * уровне контракта.
 *
 * Guards:
 *  - require_auth(_expense) — вызывает только шасси расходов;
 *  - расход найден по идентификатору записки;
 *  - на исходном источнике этого же участка достаточно свободных средств.
 *
 * @ingroup public_branch_actions
 */
[[eosio::action]] void branch::onexpovr(eosio::name coopname,
                                         eosio::checksum256 expense_hash,
                                         eosio::asset required_total) {
  require_auth(_expense);

  branch_expenses_index expenses(_branch, coopname.value);
  auto byhash = expenses.get_index<"byhash"_n>();
  auto it = byhash.find(expense_hash);
  eosio::check(it != byhash.end(),
               "BRANCH_EXPENSE_NOT_FOUND: Расход кооперативного участка не найден по идентификатору служебной записки");

  eosio::check(required_total.is_valid() && required_total.amount > 0,
               "BRANCH_EXPENSE_OVERRUN_AMOUNT_INVALID: Требуемая сумма расхода должна быть больше нуля");
  eosio::check(required_total.symbol == it->amount.symbol,
               "BRANCH_EXPENSE_SYMBOL_MISMATCH: Некорректный символ валюты в сумме перерасхода");

  if (required_total.amount <= it->amount.amount) {
    return;
  }

  const eosio::asset deficit = required_total - it->amount;
  const bool from_investors = it->source.has_value() &&
                              it->source.value() == ledger2_wallets::MARKETPLACE_INVEST_POOL;
  if (from_investors) {
    const eosio::asset free = MarketInvest::free_of(coopname, it->braname);
    eosio::check(free >= deficit,
                 std::string{"BRANCH_EXPENSE_NO_FUNDS: Недостаточно свободных средств инициаторов кооперативного участка для доплаты перерасхода: требуется "} +
                   deficit.to_string() + ", доступно " + free.to_string());
    MarketInvest::fund_pool(_branch, coopname, it->braname, deficit, expense_hash);
  } else {
    const eosio::asset common = Ledger2::get_user_available(coopname, ledger2_wallets::BRANCH_COMMON, it->braname);
    eosio::check(common >= deficit,
                 std::string{"BRANCH_EXPENSE_NO_FUNDS: Недостаточно средств общего кошелька кооперативного участка для доплаты перерасхода: требуется "} +
                   deficit.to_string() + ", доступно " + common.to_string());
    Ledger2::apply(_branch, coopname,
                   operations::branch::EXPENSE_FUND,
                   processes::branch::SPEND,
                   deficit, it->braname, expense_hash,
                   "Дополнительное выделение средств кооперативного участка под перерасход");
  }

  byhash.modify(it, RamPayer::of(expenses, coopname), [&](auto& e) {
    e.amount += deficit;
  });
}
