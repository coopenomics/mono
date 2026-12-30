/**
 * @brief Подключение аттестованного приложения на активном ребре (Уровень 2).
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::enableapp(eosio::name coopname,
                          eosio::checksum256 edge_key,
                          eosio::name app) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(app.value != 0,
               "INTERCOOP_APP_INVALID: Пустое имя подключаемого приложения");

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);
  eosio::check(it->status == static_cast<uint8_t>(LinkStatus::ACTIVE),
               "INTERCOOP_LINK_NOT_ACTIVE: Подключать приложения можно только на активном ребре");
  eosio::check(!is_app_enabled(*it, app),
               "INTERCOOP_APP_ALREADY_ENABLED: Приложение уже подключено на данном ребре");
  eosio::check(it->enabled_apps.size() < MAX_ENABLED_APPS,
               "INTERCOOP_APPS_LIMIT_EXCEEDED: Превышен лимит подключённых приложений на ребре");

  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    l.enabled_apps.push_back(app);
  });
}
