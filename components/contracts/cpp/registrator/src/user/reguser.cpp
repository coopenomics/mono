/**
 * @brief Регистрация пользователя.
 * Регистрирует аккаунт в качестве физического лица для вступления в кооператив
 * @param coopname Наименование кооператива
 * @param braname Наименование филиала
 * @param username Имя пользователя, который регистрируется
 * @param type Тип пользователя (individual, entrepreneur, organization)
 * @param statement Документ заявления на вступление
 * @param registration_hash Хэш регистрации
 * @ingroup public_actions
 * @ingroup public_registrator_actions

 * @note Авторизация требуется от аккаунта: @p coopname
 */
[[eosio::action]] void registrator::reguser(eosio::name coopname, eosio::name braname, eosio::name username, eosio::name type, document2 statement, checksum256 registration_hash)
{
  require_auth(coopname);
  
  auto cooperative = get_cooperative_or_fail(coopname);
  
  accounts_index accounts(_registrator, _registrator.value);
  auto new_user = accounts.find(username.value);
  eosio::check(new_user != accounts.end(), "Участник не найден в картотеке аккаунтов");
  eosio::check(type == "individual"_n || type == "entrepreneur"_n || type == "organization"_n, "Неверный тип пользователя, допустимы только: individual, entrepreneur и organization.");
  // Организация (в том числе кооператив при взаимном членстве Федерации v4.0)
  // вправе вступать в несколько кооперативов в одной подсети без сброса карточки
  // и без потери ранее записанных хранилищ. Для individual и entrepreneur
  // прежняя блокировка повторной карточки сохраняется.
  const bool is_org_rejoin = (type == "organization"_n && new_user -> type == "organization"_n);
  eosio::check(new_user -> type == ""_n || is_org_rejoin, "Аккаунт уже получил карточку участника, повторное получение невозможно.");
  
  participants_index participants(_soviet, coopname.value);
  auto participant = participants.find(username.value);
  eosio::check(participant == participants.end(), "Участник уже является членом кооператива");

  accounts.modify(new_user, RamPayer::of(accounts, coopname), [&](auto &c)
  {
    c.type = type;
    if (std::find(c.storages.begin(), c.storages.end(), coopname) == c.storages.end()) {
      c.storages.push_back(coopname);
    }
  });
  
  eosio::asset minimum = asset(0, _root_govern_symbol);
  eosio::asset initial = asset(0, _root_govern_symbol); 
  
  if (type == "organization"_n) {
    minimum = cooperative.org_minimum.value();
    initial = cooperative.org_initial.value();
  } else {
    minimum = cooperative.minimum;
    initial = cooperative.initial;
  }
  
  // проверяем существование кооперативного участка
  if (braname != ""_n) get_branch_or_fail(coopname, braname);
  
  // Проверяем подпись документа
  verify_document_or_fail(statement);
  // Заявление о вступлении подписывает сам кандидат: транзакцию шлёт кооператив,
  // и без сверки ключа с аккаунтом чужой подписью можно было бы вступить за другого.
  verify_signer_keys_or_fail(statement, username);
  
  Registrator::candidates_index candidates(_registrator, coopname.value);
  auto candidate = candidates.find(username.value);
  eosio::check(candidate == candidates.end(), "Кандидат уже существует");
  eosio::check(!Registrator::get_candidate_by_hash(coopname, registration_hash).has_value(),
               "REGISTRATOR_REGISTRATION_HASH_DUPLICATE: Регистрация с этим хэшем уже существует");
  
  candidates.emplace(RamPayer::of(candidates, coopname), [&](auto &c) {
    c.coopname = coopname;
    c.username = username;
    c.braname = braname;
    c.status = "created"_n;
    c.statement = statement;
    c.created_at = current_time_point();
    c.registration_hash = registration_hash;
    c.initial = initial;
    c.minimum = minimum;
  });
  
  Action::send<newpackage_interface>(
    _soviet,
    "newpackage"_n,
    _registrator,
    coopname,
    username,
    "joincoop"_n,
    registration_hash
  );

  
  // создаём объект входящего платежа в gateway с коллбэком после обработки
  action(permission_level{ _registrator, "active"_n}, _gateway, "createinpay"_n,
    std::make_tuple(
      coopname, 
      username, 
      registration_hash, 
      initial + minimum,
      _registrator, 
      "confirmpay"_n,
      "declinepay"_n
    )
  ).send();
}
