/**
 * @brief Отказ председателя совета в подписи акта приёма-передачи РИД
 * не допускается: совет уже принял решение о приёме РИД, подпись председателя
 * под актом исполняет это решение. Вызывается контрактом совета (`soviet::declineapprv`)
 * и всегда отклоняет отказ, оставляя одобрение на подписи.
 *
 * @param coopname Наименование кооператива
 * @param username Наименование пользователя (председателя)
 * @param result_hash Хеш результата
 * @param reason Причина отклонения
 * @ingroup public_actions
 * @ingroup public_capital_actions
 * @note Авторизация требуется от аккаунта: @p _soviet
 */
void capital::dclact2(eosio::name coopname, eosio::name username, checksum256 result_hash, std::string reason) {
  require_auth(_soviet);
  eosio::check(false,
               "CAPITAL_RID_ACT_DECLINE_FORBIDDEN: Совет уже принял решение о приёме результата — "
               "председатель подписывает акт, отказ в подписи не предусмотрен");
}
