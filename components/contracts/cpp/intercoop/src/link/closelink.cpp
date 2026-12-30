/**
 * @brief Окончательное закрытие федеративной связи и освобождение RAM цепи.
 *
 * Допустимо только из статуса SUSPENDED после обнуления всех сальдо
 * (`outbound_balance`, `inbound_balance` и кошелька `w.ico.clear` в ledger2)
 * и фиксации финального Акта сверки (если по ребру проводились операции).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::closelink(eosio::name coopname,
                          eosio::checksum256 edge_key) {
  require_auth(coopname);
  require_active_coop(coopname);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  eosio::check(it->status == static_cast<uint8_t>(LinkStatus::SUSPENDED),
               "INTERCOOP_INVALID_LINK_STATUS: Закрыть можно только связь в статусе выхода (SUSPENDED)");
  eosio::check(it->outbound_balance.amount == 0 && it->inbound_balance.amount == 0,
               "INTERCOOP_OPEN_BALANCE_NONZERO: Нельзя закрыть связь при ненулевом сальдо обязательств");

  if (it->open_balance_limit.symbol == _root_govern_symbol) {
    const eosio::asset clear_bal =
      Ledger2::get_user_available(coopname, ledger2_wallets::INTERCOOP_CLEARING, it->peer_account);
    eosio::check(clear_bal.amount == 0,
                 "INTERCOOP_OPEN_BALANCE_NONZERO: Нельзя закрыть связь при ненулевом остатке клирингового кошелька");
  }

  if (it->ledger_seq > 0) {
    eosio::check(it->last_reconcile_hash != checksum256{},
                 "INTERCOOP_RECONCILE_REQUIRED: Нельзя закрыть связь без подписанного финального Акта сверки");
  }

  links.erase(it);
}
