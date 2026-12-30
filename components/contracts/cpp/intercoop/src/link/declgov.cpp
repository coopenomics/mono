/**
 * @brief Коллбэк Совета: отклонена повестка управления статусом (icpause / icresume / icsuspend).
 *
 * Связь сохраняет текущий статус без изменений.
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::declgov(eosio::name coopname,
                        eosio::checksum256 hash,
                        std::string reason) {
  require_auth(_soviet);
  (void)reason;

  links_index links(_intercoop, coopname.value);
  find_link_or_fail(links, hash);
}
