/**
 * @brief Инициация окончательного выхода из федеративной связи (icsuspend, строго через Совет).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::proposesusp(eosio::name coopname,
                            eosio::name username,
                            eosio::checksum256 edge_key,
                            document2 statement) {
  validate_governance_proposal(
    coopname,
    edge_key,
    statement,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::ACTIVE) ||
             s == static_cast<uint8_t>(LinkStatus::DEGRADED) ||
             s == static_cast<uint8_t>(LinkStatus::PAUSED);
    },
    "INTERCOOP_INVALID_LINK_STATUS: Выйти можно только из активной, деградировавшей или приостановленной связи"
  );

  Soviet::create_agenda(
    _intercoop,
    coopname,
    username,
    _intercoop_suspend_action,
    edge_key,
    _intercoop,
    "cfmsusp"_n,
    "declgov"_n,
    statement,
    std::string("")
  );
}
