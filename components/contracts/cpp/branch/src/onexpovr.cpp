/**
 * @brief Callback шасси расходов — добор средств участка под перерасход (C28-120).
 *
 * Вызывается inline из `expense::overspendexp` ДО списания доплаты из пула
 * (`w.brn.expns` или `w.mkt.ipool`). Если требуемая сумма по служебной записке
 * (сумма фактических оплаченных и плановых неоплаченных позиций) превышает уже
 * выделенный под эту записку объём `it->amount`, участок добирает разницу строго
 * из свободных средств этого же кооперативного участка: для чисто инициаторской
 * записки — из пула инициаторов `w.mkt.ipool`, для записки с основным источником
 * `w.brn.expns` — сначала из общего кошелька `w.brn.common`, а недостающее из
 * пула инициаторов `w.mkt.ipool` (задача 99D-46). Тратить средства других
 * участков невозможно на уровне контракта.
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
  const eosio::asset old_invest = it->invest_part(ledger2_wallets::MARKETPLACE_INVEST_POOL);
  const bool pure_investors =
    it->source.has_value() &&
    it->source.value() == ledger2_wallets::MARKETPLACE_INVEST_POOL &&
    it->common_part(ledger2_wallets::MARKETPLACE_INVEST_POOL).amount == 0;

  eosio::asset add_common(0, deficit.symbol);
  eosio::asset add_invest(0, deficit.symbol);

  if (pure_investors) {
    const eosio::asset free = MarketInvest::free_of(coopname, it->braname);
    eosio::check(free >= deficit,
                 std::string{"BRANCH_EXPENSE_NO_FUNDS: Недостаточно свободных средств инициаторов кооперативного участка для доплаты перерасхода: требуется "} +
                   deficit.to_string() + ", доступно " + free.to_string());
    add_invest = deficit;
  } else {
    // Доплата перерасхода берёт сначала свободный остаток общего кошелька
    // участка, а недостающую часть добирает из свободных средств инициаторов
    // (задача 99D-46; зеркалит разбиение в expense::overspendexp).
    const eosio::asset common = Ledger2::get_user_available(coopname, ledger2_wallets::BRANCH_COMMON, it->braname);
    const eosio::asset free   = MarketInvest::free_of(coopname, it->braname);
    const int64_t common_avail = common.amount > 0 ? common.amount : 0;
    const int64_t free_avail   = free.amount > 0 ? free.amount : 0;
    eosio::check(static_cast<__int128>(common_avail) + static_cast<__int128>(free_avail) >= static_cast<__int128>(deficit.amount),
                 std::string{"BRANCH_EXPENSE_NO_FUNDS: Недостаточно средств участка и инициаторов для доплаты перерасхода: требуется "} +
                   deficit.to_string() + ", на общем кошельке участка " + common.to_string() +
                   ", свободных средств инициаторов " + free.to_string());
    const int64_t take_common = deficit.amount < common_avail ? deficit.amount : common_avail;
    add_common = eosio::asset(take_common, deficit.symbol);
    add_invest = eosio::asset(deficit.amount - take_common, deficit.symbol);
  }

  if (add_common.amount > 0) {
    Ledger2::apply(_branch, coopname,
                   operations::branch::EXPENSE_FUND,
                   processes::branch::SPEND,
                   add_common, it->braname, expense_hash,
                   "Дополнительное выделение средств кооперативного участка под перерасход");
  }
  if (add_invest.amount > 0) {
    MarketInvest::fund_pool(_branch, coopname, it->braname, add_invest, expense_hash);
  }

  byhash.modify(it, RamPayer::of(expenses, coopname), [&](auto& e) {
    e.amount += deficit;
    e.invest_amount = old_invest + add_invest;
  });
}
