#pragma once

#include <algorithm>
#include <eosio/eosio.hpp>

#include "../consts.hpp"
#include "table_registrator_accounts.hpp"

account get_account_or_fail(eosio::name username) {
  accounts_index accounts(_registrator, _registrator.value);
  auto account_row = accounts.find(username.value);
  eosio::check(account_row != accounts.end(), "Аккаунт не найден");

  return *account_row;
}

// Возврат аккаунта к состоянию «можно подать заявку заново»: снимаем карточку
// участника (type) и сторейджи, которые проставил reguser. Сам аккаунт (username,
// ключи) сохраняется — повторная подача идёт на том же аккаунте. Вызывается при
// терминальном закрытии кандидата (отказ совета + возврат взноса): после этого
// reguser снова проходит проверку type=="" и принимает новое заявление.
//
// Для организации (Федерация v4.0), уже состоящей в других кооперативах подсети,
// удаляется только отклонённый coopname из storages; type сбрасывается лишь
// когда storages стал пуст, чтобы отказ в одном кооперативе не разрушил
// действующие членства организации в остальных.
inline void reset_account_card(eosio::name username, eosio::name coopname = ""_n) {
  accounts_index accounts(_registrator, _registrator.value);
  auto account_row = accounts.find(username.value);
  if (account_row == accounts.end()) return;
  accounts.modify(account_row, RamPayer::of(accounts), [&](auto &a) {
    if (a.type == "organization"_n && coopname.value != 0) {
      a.storages.erase(
        std::remove(a.storages.begin(), a.storages.end(), coopname),
        a.storages.end()
      );
      if (a.storages.empty()) {
        a.type = ""_n;
      }
    } else {
      a.type = ""_n;
      a.storages.clear();
    }
  });
}
