/**
 * @brief Миграция данных контракта.
 * Разовая нормализация типа аккаунта в registrator::accounts
 * @ingroup public_actions
 * @ingroup public_registrator_actions

 * @note Авторизация требуется от аккаунта: @p registrator
 */
[[eosio::action]] void registrator::migrate() {
  require_auth(_registrator);

  // ──────────────────────────────────────────────────────────────────────────
  // Разовая нормализация account.type (инцидент 2026-08-10).
  //
  // Причина: аккаунты первичного бутстрапа цепи (registrator == eosio) осели в
  // registrator::accounts с типом "user"_n — значением, которое ни reguser, ни
  // adduser не допускают (там разрешены только individual/entrepreneur/
  // organization). Пока такой тип не нормализован, аккаунт не проходит проверки
  // вида `account.type == "individual"_n` — createbranch/editbranch/addtrusted/
  // confirmdec (branch) и createboard/updateboard (soviet), то есть аккаунт
  // нельзя назначить председателем кооперативного участка или членом совета.
  // На testnet под это попал ровно один аккаунт — `ant` (первый аккаунт цепи,
  // registered_at 2024-10-01, registrator=eosio); на проде таких нет.
  //
  // Источник истины — soviet::participants: там у того же пайщика тип проставлен
  // корректно (у `ant` в scope voskhod — individual). Берём тип оттуда, перебирая
  // кооперативы из acc.storages; если членства нет ни в одном (или тип у пайщика
  // не заполнен — binary_extension), падаем на "individual"_n: аккаунты
  // организаций заводятся только через regcoop/createbranch и всегда несут
  // корректный "organization"_n, поэтому невалидный тип означает физлицо.
  //
  // Идемпотентно: повторный прогон не находит невалидных типов → no-op.
  accounts_index accounts(_registrator, _registrator.value);

  for (auto acc = accounts.begin(); acc != accounts.end(); ++acc) {
    if (acc->type == "individual"_n || acc->type == "entrepreneur"_n || acc->type == "organization"_n)
      continue;

    eosio::name resolved = "individual"_n;

    for (const auto &coopname : acc->storages) {
      participants_index participants(_soviet, coopname.value);
      auto part = participants.find(acc->username.value);
      if (part == participants.end() || !part->type.has_value())
        continue;

      eosio::name part_type = part->type.value();
      if (part_type == "individual"_n || part_type == "entrepreneur"_n || part_type == "organization"_n) {
        resolved = part_type;
        break;
      }
    }

    accounts.modify(acc, RamPayer::of(accounts), [&](auto &row) { row.type = resolved; });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Оператор существующих кооперативов (2026-08-10).
  //
  // Поле «родитель» лежало в реестре с самого начала и не заполнялось ничем: ни
  // одно действие в него не писало, и на всех сетях оно пусто у всех. Задумано
  // оно было не под дочерние организации — кооперативы друг друга не учреждают,
  // такой связи в кооперации нет, — а под ту единственную связь, которая между
  // ними есть: кто чью установку держит.
  //
  // Смысл полю придан задачей о цепочке доверия: оператор обязан продлевать
  // заверения обслуживаемым кооперативам, иначе удостоверения их пайщиков
  // перестают подтверждаться. Обходить их по расписанию он может, только зная,
  // кто это.
  //
  // Все подключённые кооперативы обслуживает ведущий сети: их установки
  // разворачивал он. Сам ведущий держит свою установку сам, и родитель у него
  // остаётся пустым — пустой родитель это и означает.
  //
  // Заблокированные и ожидающие мигрируются наравне с действующими: статус
  // говорит о состоянии кооператива, а не о том, кто его обслуживает. Выдачу и
  // продление заверений статус ограничивает отдельно.
  //
  // Идемпотентно: заполненный родитель не трогается, повторный прогон ничего не
  // меняет.
  //
  // Оговорка, о которой лучше знать: кооперативу, у которого оператора сняли
  // намеренно, следующий деплой проставит ведущего обратно — миграция ведь
  // отличает «не заполнено» от «снято» только по пустоте, а другого признака в
  // записи нет. Пока собственных установок ни у кого, кроме ведущего, нет, это
  // безвредно; когда появятся, признак придётся завести явный.
  cooperatives2_index coops2(_registrator, _registrator.value);

  // ──────────────────────────────────────────────────────────────────────────
  // Роли сети (28.11.2026): ведущий и список операторов хранятся в цепи.
  //
  // Раньше ведущий был константой `_provider`, вкомпилированной в контракты, а
  // списка операторов не было вовсе: оператором записывался любой действующий
  // кооператив. Миграция записывает действующего ведущего строкой `network` и
  // вносит его в список операторов: до сих пор все кооперативы подключал он.
  // Идемпотентно: записанная строка и назначенный оператор не трогаются.
  const eosio::name lead = network_lead();
  Registrator::network_singleton network(_registrator, _registrator.value);
  if (!network.exists()) network.set(Registrator::network_state{lead}, _registrator);

  Registrator::operators_index operators(_registrator, _registrator.value);
  auto lead_coop = coops2.find(lead.value);
  if (lead_coop != coops2.end() && lead_coop->is_cooperative && operators.find(lead.value) == operators.end()) {
    operators.emplace(RamPayer::of(operators), [&](auto &row) {
      row.username = lead;
      row.appointed_at = eosio::time_point_sec(eosio::current_time_point().sec_since_epoch());
    });
  }

  for (auto it = coops2.begin(); it != coops2.end(); ++it) {
    if (!it->is_cooperative) continue;
    if (it->username == lead) continue;
    if (it->parent_username != eosio::name()) continue;

    coops2.modify(it, RamPayer::of(coops2), [&](auto& coop) {
      coop.parent_username = lead;
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Принятые советом пайщики, застрявшие в «pending» (инцидент 2026-09-08).
  //
  // Статус «active» в registrator::accounts ставится только в confirmreg — по
  // решению совета о приёме — либо сразу в adduser при импорте. Но три
  // аккаунта ВОСХОДа октября 2024 (pgrzosdeyuwg, honruwpdxtty, vvqamckynxod)
  // приняты советом — в soviet::participants у них «accepted», взносы
  // признаны, — а в картотеке так и остались «pending»: их приём прошёл ещё
  // старой редакцией контракта, которая статус аккаунта не поднимала.
  //
  // Пока эти два реестра расходятся, кабинет живёт наполовину: он пускает по
  // членству (participant_account есть), а защищённые страницы открывает по
  // user_account.status == active — и уводит принятого пайщика на регистрацию.
  // Так po-chest@mail.ru не мог войти после восстановления доступа.
  //
  // Источник истины — soviet::participants, как и в нормализации типа выше:
  // членство в реестре совета со статусом «accepted» и означает, что совет
  // человека принял. Перебираем кооперативы из acc.storages; достаточно одного.
  // Трогаем только «pending»: «blocked» ставит выход из кооператива, и он же
  // удаляет пайщика из реестра, так что под условие он не попадёт — но явная
  // проверка дешевле, чем полагаться на это.
  //
  // Идемпотентно: у поднятых аккаунтов статус уже «active» → no-op.
  for (auto acc = accounts.begin(); acc != accounts.end(); ++acc) {
    if (acc->status != "pending"_n)
      continue;

    bool accepted = false;

    for (const auto &coopname : acc->storages) {
      participants_index participants(_soviet, coopname.value);
      auto part = participants.find(acc->username.value);
      if (part != participants.end() && part->is_active()) {
        accepted = true;
        break;
      }
    }

    if (!accepted)
      continue;

    accounts.modify(acc, RamPayer::of(accounts), [&](auto &row) { row.status = "active"_n; });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Разовое удаление ТЕСТОВОГО пайщика ВОСХОДа hwpzzazaupgh (C28-42,
  // 09.11.2026): учётная запись «Тестер Тест Тестович», принятая на боевой цепи
  // при проверке регистрации. Решение председателя — убрать целиком. Строку
  // реестра пайщиков стирает soviet::migrate, здесь — запись картотеки.
  // Список синхронизирован с soviet::migrate и ledger2::migrate.
  // Идемпотентно: при повторном прогоне записи нет → no-op.
  {
    const eosio::name TEST_COOP = "voskhod"_n;
    const eosio::name TEST_PARTICIPANT = "hwpzzazaupgh"_n;

    accounts_index test_accounts(_registrator, _registrator.value);
    auto acc = test_accounts.find(TEST_PARTICIPANT.value);
    // Трогаем только запись, заведённую этим кооперативом.
    if (acc != test_accounts.end() && acc->registrator == TEST_COOP)
      test_accounts.erase(acc);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Пересчёт счётчика активных пайщиков (C28-42, 09.11.2026).
  //
  // Счётчик — знаменатель кворума общего собрания (meet::vote). Его ведут
  // приращения: confirmreg/adduser прибавляют, block/delpartcpnt вычитают. До
  // 09.11.2026 разблокировка пайщика обратно не прибавляла, и счётчик ВОСХОДа
  // разошёлся с реестром: 45 при 46 пайщиках с правом голоса. Разблокировка
  // исправлена (incparticpnt), а накопленное расхождение снимает пересчёт.
  //
  // Источник истины — soviet::participants: в счётчике пайщик, принятый советом
  // и с правом голоса (ровно то, что прибавляют confirmreg/adduser и вычитают
  // block/delpartcpnt). Пересчитываются все кооперативы, у которых счётчик уже
  // заведён; без счётчика кооператив не трогается — его заведёт первый приём.
  //
  // Порядок раскатки: registrator::migrate идёт раньше soviet::migrate. Тестера
  // ВОСХОДа пересчёт ещё видит в реестре, и soviet::migrate вычитает его сам при
  // удалении строки — к концу раскатки счётчик верен.
  //
  // Перебор реестров — разовая работа раскатки: кооперативов на сети единицы,
  // пайщиков в каждом — десятки. Идемпотентно: верный счётчик не меняется.
  //
  // Там же пересчитывается флаг мажоритарной системы: 18.11.2026 порог поднят
  // до 100 активных пайщиков, а миграция до этого флаг не трогала — кооператив
  // с тремя участками и меньшим числом пайщиков оставался на системе участков
  // до первого изменения счётчика или числа участков.
  for (auto it = coops2.begin(); it != coops2.end(); ++it) {
    if (!it->is_cooperative) continue;

    if (it->active_participants_count.has_value()) {
      participants_index participants(_soviet, it->username.value);
      uint64_t active = 0;
      for (auto p = participants.begin(); p != participants.end(); ++p) {
        if (p->is_active() && p->has_vote) active++;
      }

      if (it->active_participants_count.value() != active) {
        coops2.modify(it, RamPayer::of(coops2), [&](auto& coop) {
          coop.active_participants_count = active;
        });
      }
    }

    sync_branched(coops2, it);
  }
}
