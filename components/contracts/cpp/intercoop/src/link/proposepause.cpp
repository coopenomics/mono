/**
 * @brief Инициация временной паузы федеративной связи (icpause, строго через Совет).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::proposepause(eosio::name coopname,
                             eosio::name username,
                             eosio::checksum256 edge_key,
                             document2 statement) {
  validate_governance_proposal(
    coopname,
    edge_key,
    statement,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::ACTIVE) ||
             s == static_cast<uint8_t>(LinkStatus::DEGRADED);
    },
    "INTERCOOP_INVALID_LINK_STATUS: Приостановить можно только активную или деградировавшую связь"
  );

  Soviet::create_agenda(
    _intercoop,
    coopname,
    username,
    _intercoop_pause_action,
    edge_key,
    _intercoop,
    "cfmpause"_n,
    "declgov"_n,
    statement,
    std::string("")
  );
}
