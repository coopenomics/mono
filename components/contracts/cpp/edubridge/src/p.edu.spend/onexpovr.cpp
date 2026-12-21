/**
 * @brief Коллбэк шасси расходов — добор средств программы под перерасход (C28-120).
 *
 * Вызывается inline из `expense::overspendexp` ДО списания доплаты из пула
 * `w.edu.expns`. Если требуемая сумма по служебной записке (сумма фактических
 * оплаченных и плановых неоплаченных позиций) превышает уже выделенный под эту
 * записку объём `it->amount`, программа добирает разницу из свободного фонда
 * `w.edu.fund` (`o.edu.expfnd`) и увеличивает `it->amount`, чтобы оплата не
 * зависела от остатка других расходов в пуле.
 *
 * Guards:
 *  - require_auth(_expense) — вызывает только шасси расходов;
 *  - расход найден по идентификатору записки;
 *  - достаточность средств фонда проверяет перевод `o.edu.expfnd`.
 *
 * @ingroup public_edubridge_actions
 */
void edubridge::onexpovr(eosio::name coopname,
                         eosio::checksum256 expense_hash,
                         eosio::asset required_total) {
  require_auth(_expense);

  edu_expenses_index expenses(_edubridge, coopname.value);
  auto byhash = expenses.get_index<"byhash"_n>();
  auto it = byhash.find(expense_hash);
  eosio::check(it != byhash.end(),
               "EDUBRIDGE_EXPENSE_NOT_FOUND: Расход программы не найден по идентификатору служебной записки");

  eosio::check(required_total.is_valid() && required_total.amount > 0,
               "EDUBRIDGE_EXPENSE_OVERRUN_AMOUNT_INVALID: Требуемая сумма расхода должна быть больше нуля");
  eosio::check(required_total.symbol == it->amount.symbol,
               "EDUBRIDGE_EXPENSE_SYMBOL_INVALID: Некорректный символ валюты в сумме перерасхода");

  if (required_total.amount <= it->amount.amount) {
    return;
  }

  const eosio::asset deficit = required_total - it->amount;
  Ledger2::apply(_edubridge, coopname,
                 operations::edubridge::EXPENSE_FUND,
                 processes::edubridge::SPEND,
                 deficit, coopname, expense_hash,
                 "Дополнительное выделение средств ЦПП «Образование» под перерасход");

  byhash.modify(it, RamPayer::of(expenses, coopname), [&](auto& e) {
    e.amount += deficit;
  });
}
