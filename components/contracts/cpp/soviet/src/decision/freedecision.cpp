/**
 * @brief Создание свободного решения совета
 * Создает свободное решение совета без привязки к конкретному типу действия.
 * Позволяет инициировать голосование по произвольному вопросу.
 * @param coopname Наименование кооператива
 * @param username Наименование пользователя, создающего решение
 * @param document Документ с описанием решения
 * @param meta Дополнительные метаданные
 * @ingroup public_actions
 * @ingroup public_soviet_actions

 * @note Авторизация требуется от аккаунта: @p username
 */
[[eosio::action]] void soviet::freedecision(eosio::name coopname, eosio::name username, document2 document, std::string meta) {
  
  check_auth_or_fail(_soviet, coopname, username, "freedecision"_n);

  // Свободное решение — инструмент совета: подаёт только член совета или председатель.
  auto board = get_board_by_type_or_fail(coopname, "soviet"_n);
  eosio::check(board.is_valid_member(username),
               "SOVIET_FREE_DECISION_NOT_COUNCIL: Подать свободное решение может только член совета кооператива");

  // Подписанный документ: подпись инициатора обязательна, её ключ принадлежит
  // его аккаунту. Неподписанный черновик допускаем только от самого кооператива
  // (системные шаги онбординга и фабрики утверждений публикуют повестку за
  // председателя без его личного ключа; цепочку хэшей у них проверяет контроллер).
  if (!document.signatures.empty()) {
    verify_document_or_fail(document, {username});
    verify_signer_keys_or_fail(document, username);
  } else {
    eosio::check(has_auth(coopname) || has_auth(_soviet),
                 "SOVIET_FREE_DECISION_SIGNATURE_REQUIRED: Документ свободного решения должен быть подписан инициатором");
    eosio::check(!is_empty_document(document), "DOCUMENT_HASH_REQUIRED: Хэш документа не может быть пустым");
  }

  // Один документ — одно открытое решение: повтор из двойного нажатия или повтора запроса не плодит вопросы.
  decisions_index decisions(_soviet, coopname.value);
  auto by_hash = decisions.get_index<"byhash"_n>();
  eosio::check(by_hash.find(document.hash) == by_hash.end(),
               "SOVIET_FREE_DECISION_DUPLICATE: Решение с этим документом уже есть в повестке совета");
  
  // Вызываем createagenda вместо прямой записи и newsubmitted.
  // Это обеспечивает эмиссию action::soviet::createagenda для оповещения членов совета.
  action(permission_level{_soviet, "active"_n}, _soviet, "createagenda"_n,
    std::make_tuple(
      coopname,
      username,
      _free_decision_action,
      document.hash,
      _soviet,
      "freedecision"_n,
      ""_n,
      document,
      meta
    )
  ).send();
}



void soviet::freedecision_effect(eosio::name executer, eosio::name coopname, uint64_t decision_id) { 

  decisions_index decisions(_soviet, coopname.value);
  auto decision = decisions.find(decision_id);
  
  
  Action::send<newresolved_interface>(
    _soviet,
    "newresolved"_n,
    _soviet,
    coopname,
    decision -> username,
    decision -> type,
    decision -> hash.value(),
    decision -> statement
  );
  
  Action::send<newdecision_interface>(
    _soviet,
    "newdecision"_n,
    _soviet,
    coopname,
    decision -> username,
    decision -> type,
    decision -> hash.value(),
    decision -> authorization
  );


  decisions.erase(decision);

};