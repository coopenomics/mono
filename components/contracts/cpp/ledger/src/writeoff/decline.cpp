/**
 * @brief Отклонение операции списания от gateway
 * Коллбэк от gateway при отклонении операции
 * @param coopname Наименование кооператива
 * @param writeoff_hash Хэш операции списания для отклонения
 * @param reason Причина отклонения операции
 * @ingroup public_actions
 * @ingroup public_ledger_actions

 * @note Авторизация требуется от аккаунта: @p gateway или @p soviet
 */
[[eosio::action]]
void ledger::decline(eosio::name coopname, checksum256 writeoff_hash, std::string reason) {
  // Может быть вызван от _soviet (отклонение решения) или _gateway (отклонение платежа)
  eosio::check(has_auth(_soviet) || has_auth(_gateway), "Недостаточно прав для отклонения операции");

  auto writeoff_opt = Ledger::get_writeoff_by_hash(writeoff_hash);
  eosio::check(writeoff_opt.has_value(), "Операция не найдена");
  
  auto writeoff = writeoff_opt.value();
  eosio::check(writeoff.coopname == coopname, "Неверный кооператив");
  // Одобренное советом списание не отменяется по факту нехватки средств:
  // оно остаётся «approved» до исполнения (complete упадёт с ошибкой, пока
  // заблокированной суммы недостаточно). Отклонить можно только заявку,
  // ещё ожидающую решения совета.
  eosio::check(writeoff.status == "pending"_n,
               "LEDGER_DECLINE_NOT_PENDING: Отклонить можно только заявку, ожидающую решения совета");

  // Возвращаем заблокированные средства на доступные
  laccounts_index accounts(_ledger, coopname.value);
  auto account_iter = accounts.find(writeoff.account_id);
  eosio::check(account_iter != accounts.end(), "Счет не найден");
  eosio::check(account_iter->blocked >= writeoff.quantity,
               "LEDGER_INSUFFICIENT_BLOCKED: Недостаточно заблокированных средств для отмены списания");
  accounts.modify(account_iter, RamPayer::of(accounts, coopname), [&](auto& acc) {
    acc.blocked -= writeoff.quantity;
    acc.available += writeoff.quantity;
  });

  // Удаляем заявку
  writeoffs_index writeoffs(_ledger, _ledger.value);
  auto writeoff_iter = writeoffs.find(writeoff.id);
  writeoffs.erase(writeoff_iter);
} 