/**
 * @brief Запись парного обязательства в он-чейн двустороннюю книгу ребра.
 *
 * Проверяет статус ребра (допускает доведение начатых операций в PAUSED /
 * DEGRADED / SUSPENDED; отклоняет PROPOSED / CLOSED), аттестацию приложения,
 * порядок seq, предел открытого нетто-сальдо (`|outbound - inbound| <= limit`,
 * включая режим предоплаты `limit == 0`), собирает каноническую ASCII-строку
 * JCS (RFC 8785) с абсолютными debtor/creditor и обновляет бегущий хэш H_n.
 *
 * На каждой записи сверяет вычисленный H_n с переданным `expected_chain_hash`
 * (отказ `INTERCOOP_LEDGER_HASH_MISMATCH` при расхождении или пустом значении).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::recordoblg(eosio::name coopname,
                           eosio::checksum256 edge_key,
                           uint8_t direction,
                           eosio::name app,
                           eosio::asset amount,
                           eosio::checksum256 op_ref,
                           eosio::checksum256 doc_hash,
                           uint64_t seq,
                           eosio::checksum256 self_chain_id,
                           eosio::checksum256 expected_chain_hash) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(direction <= static_cast<uint8_t>(ObligationDirection::INBOUND),
               "INTERCOOP_INVALID_DIRECTION: Некорректное направление обязательства");
  eosio::check(amount.is_valid() && amount.amount > 0,
               "INTERCOOP_INVALID_AMOUNT: Сумма обязательства должна быть положительной");
  eosio::check(op_ref != checksum256{},
               "INTERCOOP_INVALID_OP_REF: Пустая ссылка на операцию (op_ref)");
  eosio::check(doc_hash != checksum256{},
               "INTERCOOP_INVALID_OP_REF: Пустой хэш первичного документа (doc_hash)");
  eosio::check(self_chain_id != checksum256{},
               "INTERCOOP_INVALID_PEER: Пустой идентификатор собственной подсети (self_chain_id)");

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  eosio::check(!(self_chain_id == it->peer_chain_id && coopname == it->peer_account),
               "INTERCOOP_INVALID_PEER: Нельзя записать обязательство кооператива перед самим собой");

  eosio::check(it->status != static_cast<uint8_t>(LinkStatus::PROPOSED) &&
               it->status != static_cast<uint8_t>(LinkStatus::CLOSED),
               "INTERCOOP_INVALID_LINK_STATUS: Запись обязательства недопустима в текущем статусе связи");
  eosio::check(is_app_enabled(*it, app),
               "INTERCOOP_APP_NOT_ATTESTED: Приложение не подключено на данном федеративном ребре");
  eosio::check(amount.symbol == it->open_balance_limit.symbol,
               "INTERCOOP_CURRENCY_MISMATCH: Валюта обязательства не совпадает с учётной валютой ребра");
  eosio::check(seq == it->ledger_seq + 1ULL,
               "INTERCOOP_LEDGER_SEQ_MISMATCH: Нарушен порядок записей книги ребра");

  eosio::asset new_outbound = it->outbound_balance;
  eosio::asset new_inbound  = it->inbound_balance;
  if (direction == static_cast<uint8_t>(ObligationDirection::OUTBOUND)) {
    new_outbound += amount;
  } else {
    new_inbound += amount;
  }

  const int64_t net_abs = (new_outbound.amount >= new_inbound.amount)
    ? (new_outbound.amount - new_inbound.amount)
    : (new_inbound.amount - new_outbound.amount);

  eosio::check(net_abs <= it->open_balance_limit.amount,
               "INTERCOOP_EDGE_LIMIT_EXCEEDED: Превышен лимит открытого сальдо по федеративному ребру");

  // Абсолютные стороны обязательства (debtor / creditor) обеспечивают
  // байт-в-байт совпадение JCS и бегущего хэша H_n на обоих узлах ребра.
  const bool is_outbound = (direction == static_cast<uint8_t>(ObligationDirection::OUTBOUND));
  const checksum256& debtor_chain   = is_outbound ? self_chain_id : it->peer_chain_id;
  const eosio::name  debtor_acc     = is_outbound ? coopname      : it->peer_account;
  const checksum256& creditor_chain = is_outbound ? it->peer_chain_id : self_chain_id;
  const eosio::name  creditor_acc   = is_outbound ? it->peer_account  : coopname;

  const std::string jcs = build_obligation_jcs(
    amount,
    app,
    creditor_chain,
    creditor_acc,
    debtor_chain,
    debtor_acc,
    doc_hash,
    op_ref,
    seq
  );
  const checksum256 next_hash = next_ledger_hash(it->ledger_chain_hash, jcs);

  // FR28 / NFR7: Hₙ сверяется на каждой записи обязательства — пустой ожидаемый
  // хэш не пропускает сверку, а отклоняется как расхождение.
  eosio::check(next_hash == expected_chain_hash,
               "INTERCOOP_LEDGER_HASH_MISMATCH: Бегущий контрольный хэш книги ребра расходится с ожидаемым");

  const eosio::time_point_sec now(eosio::current_time_point());
  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    apply_lazy_decay(l, now);
    l.outbound_balance  = new_outbound;
    l.inbound_balance   = new_inbound;
    l.ledger_chain_hash = next_hash;
    l.ledger_seq        = seq;
  });
}
