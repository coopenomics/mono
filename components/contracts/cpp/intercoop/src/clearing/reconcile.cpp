/**
 * @brief Фиксация двустороннего Акта сверки и зачёт встречных обязательств.
 *
 * Блокирует закрытие периода при расхождении бегущего контрольного хэша книги
 * (`expected_ledger_hash != ledger_chain_hash`). Выполняет взаимозачёт на сумму
 * `offset = min(outbound_balance, inbound_balance)`, увеличивает затухающий вес
 * клиринга W_clear на зачтённый объём, списывает зачтённую часть с `w.ico.clear`
 * операцией `o.ico.offset` и сохраняет контрольную точку Акта сверки в цепи.
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::reconcile(eosio::name coopname,
                          eosio::checksum256 edge_key,
                          eosio::checksum256 expected_ledger_hash,
                          eosio::checksum256 reconcile_act_hash,
                          document2 reconcile_act) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(reconcile_act_hash != checksum256{},
               "INTERCOOP_RECONCILE_HASH_REQUIRED: Пустой хэш Акта сверки");
  require_signed_document(reconcile_act);
  eosio::check(reconcile_act.hash == reconcile_act_hash,
               "INTERCOOP_DOCUMENT_HASH_MISMATCH: Хэш Акта сверки не совпадает с хэшем подписанного документа");

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  eosio::check(it->status != static_cast<uint8_t>(LinkStatus::PROPOSED) &&
               it->status != static_cast<uint8_t>(LinkStatus::CLOSED),
               "INTERCOOP_INVALID_LINK_STATUS: Сверка недопустима в текущем статусе связи");
  eosio::check(expected_ledger_hash == it->ledger_chain_hash,
               "INTERCOOP_LEDGER_HASH_MISMATCH: Бегущий контрольный хэш книги ребра не совпадает — закрытие периода заблокировано");

  const int64_t offset_amount = std::min(it->outbound_balance.amount, it->inbound_balance.amount);
  const eosio::time_point_sec now(eosio::current_time_point());

  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    apply_lazy_decay(l, now);
    if (offset_amount > 0) {
      l.outbound_balance.amount -= offset_amount;
      l.inbound_balance.amount  -= offset_amount;
      const uint64_t offset_u64 = static_cast<uint64_t>(offset_amount);
      l.decayed_clearing_vol = (UINT64_MAX - l.decayed_clearing_vol < offset_u64)
        ? UINT64_MAX
        : (l.decayed_clearing_vol + offset_u64);
    }
    l.last_reconcile_hash = reconcile_act_hash;
    l.last_reconcile_at   = now;
  });

  if (offset_amount > 0 && it->open_balance_limit.symbol == _root_govern_symbol) {
    const int64_t clear_avail =
      Ledger2::get_user_available(coopname, ledger2_wallets::INTERCOOP_CLEARING, it->peer_account).amount;
    const int64_t burn_amount = std::min(offset_amount, clear_avail);
    if (burn_amount > 0) {
      Ledger2::apply(
        _intercoop,
        coopname,
        operations::intercoop::OFFSET,
        processes::intercoop::CLEARING,
        eosio::asset(burn_amount, _root_govern_symbol),
        it->peer_account,
        reconcile_act_hash,
        "Двусторонний зачёт встречных обязательств по Акту сверки, peer=" + it->peer_account.to_string()
      );
    }
  }

  Soviet::make_complete_document(
    _intercoop,
    coopname,
    coopname,
    _intercoop_reconcile_action,
    reconcile_act_hash,
    reconcile_act
  );
}
