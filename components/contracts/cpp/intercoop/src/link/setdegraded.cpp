/**
 * @brief Технический перевод ребра в DEGRADED или автовозврат DEGRADED → ACTIVE.
 *
 * Не может снять PAUSED или SUSPENDED (эти статусы управляются исключительно
 * решениями Совета). Код причины `reason_code` остаётся в action trace для parser2.
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::setdegraded(eosio::name coopname,
                            eosio::checksum256 edge_key,
                            bool degraded,
                            std::string reason_code) {
  require_auth(coopname);
  require_active_coop(coopname);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  if (degraded) {
    eosio::check(!reason_code.empty(),
                 "INTERCOOP_REASON_REQUIRED: Не указан код причины деградации связи");
    eosio::check(it->status == static_cast<uint8_t>(LinkStatus::ACTIVE) ||
                 it->status == static_cast<uint8_t>(LinkStatus::DEGRADED),
                 "INTERCOOP_INVALID_LINK_STATUS: Перевести в деградацию можно только активную связь");
    links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
      l.status = static_cast<uint8_t>(LinkStatus::DEGRADED);
    });
  } else {
    eosio::check(it->status == static_cast<uint8_t>(LinkStatus::DEGRADED),
                 "INTERCOOP_INVALID_LINK_STATUS: Вернуть в активный статус можно только связь в статусе DEGRADED");
    links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
      l.status = static_cast<uint8_t>(LinkStatus::ACTIVE);
    });
  }
}
