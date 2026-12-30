/**
 * @brief Коллбэк Совета: перевод федеративной связи в статус выхода (SUSPENDED).
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::cfmsusp(eosio::name coopname,
                        eosio::checksum256 hash,
                        document2 authorization) {
  confirm_governance_status(
    coopname,
    hash,
    authorization,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::ACTIVE) ||
             s == static_cast<uint8_t>(LinkStatus::DEGRADED) ||
             s == static_cast<uint8_t>(LinkStatus::PAUSED);
    },
    LinkStatus::SUSPENDED,
    "INTERCOOP_INVALID_LINK_STATUS: Перевести в выход можно только активную, деградировавшую или приостановленную связь"
  );
}
