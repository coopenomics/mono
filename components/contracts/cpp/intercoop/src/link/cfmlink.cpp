/**
 * @brief Коллбэк Совета: предложение федеративной связи утверждено (PROPOSED → ACTIVE).
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::cfmlink(eosio::name coopname,
                        eosio::checksum256 hash,
                        document2 authorization) {
  require_auth(_soviet);
  eosio::check(!is_empty_document(authorization),
               "INTERCOOP_DOCUMENT_REQUIRED: Отсутствует протокол решения совета об установлении связи");
  verify_document_or_fail(authorization);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, hash);
  eosio::check(it->status == static_cast<uint8_t>(LinkStatus::PROPOSED),
               "INTERCOOP_INVALID_LINK_STATUS: Связь не находится в статусе предложения (PROPOSED)");

  const eosio::time_point_sec now(eosio::current_time_point());
  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    l.status           = static_cast<uint8_t>(LinkStatus::ACTIVE);
    l.decay_updated_at = now;
  });
}
