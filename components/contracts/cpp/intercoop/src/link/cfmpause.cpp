/**
 * @brief Коллбэк Совета: перевод федеративной связи в статус PAUSED.
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::cfmpause(eosio::name coopname,
                         eosio::checksum256 hash,
                         document2 authorization) {
  confirm_governance_status(
    coopname,
    hash,
    authorization,
    [](uint8_t s) {
      return s == static_cast<uint8_t>(LinkStatus::ACTIVE) ||
             s == static_cast<uint8_t>(LinkStatus::DEGRADED);
    },
    LinkStatus::PAUSED,
    "INTERCOOP_INVALID_LINK_STATUS: Перевести в паузу можно только активную или деградировавшую связь"
  );
}
