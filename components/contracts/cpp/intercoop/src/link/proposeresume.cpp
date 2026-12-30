/**
 * @brief Инициация возобновления федеративной связи после паузы (icresume, строго через Совет).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::proposeresume(eosio::name coopname,
                              eosio::name username,
                              eosio::checksum256 edge_key,
                              document2 statement) {
  validate_governance_proposal(
    coopname,
    edge_key,
    statement,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::PAUSED);
    },
    "INTERCOOP_INVALID_LINK_STATUS: Возобновить можно только связь в статусе паузы (PAUSED)"
  );

  Soviet::create_agenda(
    _intercoop,
    coopname,
    username,
    _intercoop_resume_action,
    edge_key,
    _intercoop,
    "cfmresume"_n,
    "declgov"_n,
    statement,
    std::string("")
  );
}
