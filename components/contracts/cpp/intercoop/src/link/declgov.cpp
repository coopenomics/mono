/**
 * @brief Коллбэк Совета: отклонена повестка управления статусом (icpause / icresume / icsuspend).
 *
 * Связь сохраняет текущий статус без изменений. Если к моменту истечения или
 * отклонения повестки связь уже была закрыта (`closelink`), коллбэк завершается
 * успешно, чтобы `soviet::cancelexprd` / `declinedec` могли удалить устаревшее
 * решение из таблицы `soviet::decisions`.
 *
 * @note Авторизация требуется от аккаунта: @p soviet.
 */
void intercoop::declgov(eosio::name coopname,
                        eosio::checksum256 hash,
                        std::string reason) {
  require_auth(_soviet);
  (void)coopname;
  (void)hash;
  (void)reason;
}
