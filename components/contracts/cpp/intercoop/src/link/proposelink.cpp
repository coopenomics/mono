/**
 * @brief Предложение федеративной связи с кооперативом-партнёром (Уровень 1).
 *
 * Создаёт запись ребра в статусе PROPOSED и вносит вопрос в повестку Совета
 * (`iclink`, коллбэки `cfmlink` / `declink`). URL-строки `endpoint_url` и
 * `peer_rpc_url` в RAM не сохраняются — остаются в журнале действий для `parser2`.
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::proposelink(eosio::name coopname,
                            eosio::name username,
                            eosio::checksum256 peer_chain_id,
                            eosio::name peer_account,
                            uint8_t manifest_mode,
                            eosio::checksum256 manifest_hash,
                            uint16_t protocol_min,
                            uint16_t protocol_max,
                            eosio::asset open_balance_limit,
                            document2 statement,
                            std::string endpoint_url,
                            std::string peer_rpc_url) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(peer_chain_id != checksum256{},
               "INTERCOOP_INVALID_PEER: Пустой идентификатор подсети партнёра (peer_chain_id)");
  eosio::check(peer_account.value != 0,
               "INTERCOOP_INVALID_PEER: Пустое имя аккаунта партнёра (peer_account)");
  eosio::check(manifest_mode <= static_cast<uint8_t>(ManifestMode::PINNED_CUSTOM),
               "INTERCOOP_INVALID_MANIFEST_MODE: Недопустимый режим манифеста совместимости");
  eosio::check(manifest_hash != checksum256{},
               "INTERCOOP_INVALID_MANIFEST_HASH: Пустой хэш манифеста совместимости");
  eosio::check(protocol_min >= 1 && protocol_min <= protocol_max,
               "INTERCOOP_INVALID_PROTOCOL_RANGE: Некорректный диапазон версий протокола");
  eosio::check(open_balance_limit.is_valid() &&
               open_balance_limit.symbol.code().raw() != 0 &&
               open_balance_limit.amount >= 0,
               "INTERCOOP_INVALID_LIMIT: Некорректный лимит открытого сальдо по ребру");

  require_signed_document(statement, username);

  const checksum256 edge_key = compute_edge_key(peer_chain_id, peer_account);
  const uint64_t id = edge_id_of(edge_key);

  links_index links(_intercoop, coopname.value);
  auto existing = links.find(id);
  if (existing != links.end()) {
    eosio::check(existing->edge_key != edge_key,
                 "INTERCOOP_LINK_ALREADY_EXISTS: Федеративная связь с этим партнёром уже существует");
    eosio::check(false,
                 "INTERCOOP_EDGE_ID_COLLISION: Коллизия первичного ключа федеративного ребра");
  }

  const eosio::time_point_sec now(eosio::current_time_point());
  const eosio::asset zero_balance(0, open_balance_limit.symbol);

  links.emplace(RamPayer::of(links, coopname), [&](auto& l) {
    l.id                   = id;
    l.edge_key             = edge_key;
    l.peer_chain_id        = peer_chain_id;
    l.peer_account         = peer_account;
    l.status               = static_cast<uint8_t>(LinkStatus::PROPOSED);
    l.manifest_mode        = manifest_mode;
    l.manifest_hash        = manifest_hash;
    l.protocol_min         = protocol_min;
    l.protocol_max         = protocol_max;
    l.outbound_balance     = zero_balance;
    l.inbound_balance      = zero_balance;
    l.open_balance_limit   = open_balance_limit;
    l.decayed_clearing_vol = 0ULL;
    l.decay_updated_at     = now;
    l.ledger_chain_hash    = checksum256{};
    l.ledger_seq           = 0ULL;
    l.last_reconcile_hash  = checksum256{};
    l.last_reconcile_at    = eosio::time_point_sec(0);
    l.enabled_apps.clear();
  });

  // URL-параметры остаются в action trace для parser2, не занимая RAM цепи.
  (void)endpoint_url;
  (void)peer_rpc_url;

  Soviet::create_agenda(
    _intercoop,
    coopname,
    username,
    _intercoop_link_action,
    edge_key,
    _intercoop,
    "cfmlink"_n,
    "declink"_n,
    statement,
    std::string("")
  );
}
