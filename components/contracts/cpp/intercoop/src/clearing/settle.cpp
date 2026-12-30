/**
 * @brief Подтверждение банковского погашения нетто-остатка по федеративному ребру.
 *
 * Уменьшает `outbound_balance` (при исходящем переводе партнёру) или
 * `inbound_balance` (при входящем поступлении от партнёра) и отражает проводку
 * в ledger2 (`51 ↔ 76`):
 *  - INBOUND: сжигает остаток `w.ico.clear` через `o.ico.settle` (Дт 51 / Кт 76),
 *    а возможную часть сверх `w.ico.clear` проводит `o.ico.recv` (Дт 51 / Кт 76);
 *  - OUTBOUND: проводит исходящий банковский платёж `o.ico.pay` (Дт 76 / Кт 51).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::settle(eosio::name coopname,
                       eosio::checksum256 edge_key,
                       uint8_t direction,
                       eosio::asset amount,
                       eosio::checksum256 settlement_hash) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(direction <= static_cast<uint8_t>(ObligationDirection::INBOUND),
               "INTERCOOP_INVALID_DIRECTION: Некорректное направление погашения");
  eosio::check(amount.is_valid() && amount.amount > 0,
               "INTERCOOP_INVALID_AMOUNT: Сумма банковского погашения должна быть положительной");
  eosio::check(settlement_hash != checksum256{},
               "INTERCOOP_INVALID_OP_REF: Пустой хэш подтверждения банковского погашения");

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  eosio::check(it->status != static_cast<uint8_t>(LinkStatus::PROPOSED) &&
               it->status != static_cast<uint8_t>(LinkStatus::CLOSED),
               "INTERCOOP_INVALID_LINK_STATUS: Погашение недопустимо в текущем статусе связи");
  eosio::check(amount.symbol == it->open_balance_limit.symbol,
               "INTERCOOP_CURRENCY_MISMATCH: Валюта погашения не совпадает с учётной валютой ребра");

  const bool is_outbound = (direction == static_cast<uint8_t>(ObligationDirection::OUTBOUND));
  if (is_outbound) {
    eosio::check(it->outbound_balance.amount >= amount.amount,
                 "INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE: Сумма погашения превышает исходящее сальдо по ребру");
  } else {
    eosio::check(it->inbound_balance.amount >= amount.amount,
                 "INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE: Сумма погашения превышает входящее сальдо по ребру");
  }

  const eosio::time_point_sec now(eosio::current_time_point());
  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    apply_lazy_decay(l, now);
    if (is_outbound) {
      l.outbound_balance.amount -= amount.amount;
    } else {
      l.inbound_balance.amount -= amount.amount;
    }
  });

  if (amount.symbol == _root_govern_symbol) {
    if (is_outbound) {
      Ledger2::apply(
        _intercoop,
        coopname,
        operations::intercoop::SETTLE_PAY,
        processes::intercoop::CLEARING,
        amount,
        it->peer_account,
        settlement_hash,
        "Погашение исходящего клирингового сальдо банковским платежом, peer=" + it->peer_account.to_string()
      );
    } else {
      const int64_t clear_avail =
        Ledger2::get_user_available(coopname, ledger2_wallets::INTERCOOP_CLEARING, it->peer_account).amount;
      const int64_t burn_amount = std::min(amount.amount, clear_avail);
      if (burn_amount > 0) {
        Ledger2::apply(
          _intercoop,
          coopname,
          operations::intercoop::SETTLE,
          processes::intercoop::CLEARING,
          eosio::asset(burn_amount, _root_govern_symbol),
          it->peer_account,
          settlement_hash,
          "Погашение клирингового сальдо поступлением на расчётный счёт, peer=" + it->peer_account.to_string()
        );
      }
      const int64_t rem_amount = amount.amount - burn_amount;
      if (rem_amount > 0) {
        Ledger2::apply(
          _intercoop,
          coopname,
          operations::intercoop::SETTLE_RECV,
          processes::intercoop::CLEARING,
          eosio::asset(rem_amount, _root_govern_symbol),
          it->peer_account,
          settlement_hash,
          "Погашение входящего клирингового сальдо банковским поступлением, peer=" + it->peer_account.to_string()
        );
      }
    }
  }
}
