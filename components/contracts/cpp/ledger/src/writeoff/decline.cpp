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
  const bool by_soviet = has_auth(_soviet);
  const bool by_gateway = has_auth(_gateway);
  eosio::check(by_soviet || by_gateway, "Недостаточно прав для отклонения операции");

  auto writeoff_opt = Ledger::get_writeoff_by_hash(writeoff_hash);
  eosio::check(writeoff_opt.has_value(), "Операция не найдена");
  
  auto writeoff = writeoff_opt.value();
  eosio::check(writeoff.coopname == coopname, "Неверный кооператив");
  // Совет отклоняет заявку до решения (pending), gateway — платёж по одобренному
  // решению (approved). Оплаченную заявку (paid) отклонить нельзя. Одобренную
  // заявку нельзя отменить по факту нехватки средств: complete упадёт с
  // LEDGER_INSUFFICIENT_BLOCKED, и заявка останется approved до исполнения.
  if (by_gateway && !by_soviet) {
    eosio::check(writeoff.status == "approved"_n,
                 "LEDGER_DECLINE_NOT_APPROVED: Gateway может отклонить только одобренную заявку");
  } else {
    eosio::check(writeoff.status == "pending"_n,
                 "LEDGER_DECLINE_NOT_PENDING: Отклонить можно только заявку, ожидающую решения совета");
  }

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