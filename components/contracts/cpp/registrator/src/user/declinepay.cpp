/**
 * @brief Отклонение платежа регистрации.
 * Отклоняет оплату регистрационного взноса от gateway
 * @param coopname Наименование кооператива
 * @param registration_hash Хэш регистрации
 * @param reason Причина отклонения платежа
 * @ingroup public_actions
 * @ingroup public_registrator_actions

 * @note Авторизация требуется от аккаунта: @p gateway
 */
void registrator::declinepay(name coopname, checksum256 registration_hash, std::string reason){
  require_auth(_gateway);
  
  auto exist_candidate = Registrator::get_candidate_by_hash(coopname, registration_hash);
  
  eosio::check(exist_candidate.has_value(), "Кандидат не найден");
  eosio::check(exist_candidate -> status == "created"_n,
               "REGISTRATOR_CANDIDATE_NOT_CREATED: Кандидат не находится в статусе ожидания оплаты");
  
  Registrator::candidates_index candidates(_registrator, coopname.value);
  
  const eosio::name username = exist_candidate -> username;
  auto candidate = candidates.find(username.value);
  
  candidates.erase(candidate);

  // Кандидат закрыт до оплаты — возвращаем карточку к «можно подать заново»:
  // reguser принимает только аккаунт с пустым типом, а тип проставлен ещё в reguser.
  reset_account_card(username, coopname);
    
}