/**
 * @brief Коллбэк Совета: возобновление федеративной связи (PAUSED → ACTIVE).
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::cfmresume(eosio::name coopname,
                          eosio::checksum256 hash,
                          document2 authorization) {
  confirm_governance_status(
    coopname,
    hash,
    authorization,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::PAUSED);
    },
    LinkStatus::ACTIVE,
    "INTERCOOP_INVALID_LINK_STATUS: Возобновить можно только связь в статусе паузы (PAUSED)"
  );
}
