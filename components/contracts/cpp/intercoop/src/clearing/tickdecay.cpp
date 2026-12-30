/**
 * @brief Поштучный пересчёт экспоненциального затухания веса клиринга W_clear
 *        для одного ребра (целочисленный fixed-point Q32, 0 циклов по таблице).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::tickdecay(eosio::name coopname,
                          eosio::checksum256 edge_key) {
  require_auth(coopname);
  require_active_coop(coopname);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  const eosio::time_point_sec now(eosio::current_time_point());
  if (now.sec_since_epoch() <= it->decay_updated_at.sec_since_epoch()) {
    return;
  }

  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    apply_lazy_decay(l, now);
  });
}
