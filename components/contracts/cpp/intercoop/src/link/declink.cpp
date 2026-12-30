/**
 * @brief Коллбэк Совета: предложение федеративной связи отклонено.
 *
 * Удаляет запись PROPOSED из таблицы links, освобождая RAM цепи.
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::declink(eosio::name coopname,
                        eosio::checksum256 hash,
                        std::string reason) {
  require_auth(_soviet);
  (void)reason;

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, hash);
  eosio::check(it->status == static_cast<uint8_t>(LinkStatus::PROPOSED),
               "INTERCOOP_INVALID_LINK_STATUS: Отклонить можно только связь в статусе предложения (PROPOSED)");

  links.erase(it);
}
