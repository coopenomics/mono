#pragma once

#include <string>

#include <eosio/asset.hpp>
#include <eosio/eosio.hpp>

/**
 * Проверки участка, которые зависят от программ, работающих через участок
 * (shared-слой, задача 99D-16). Контракт branch зовёт один метод и чужих таблиц
 * не знает; какие программы держат участок, знает только этот файл. Подключается
 * из core/index.hpp после заголовков программ.
 */
namespace Branch {

/// Есть ли активное заявление на материальную помощь по участку у указанного
/// получателя (поиск строго по индексу `byusername` таблицы `branch::aids`).
inline bool has_active_aid_for_user(eosio::name coopname, eosio::name braname, eosio::name username) {
  branch_aids_index aids(_branch, coopname.value);
  auto by_user = aids.get_index<"byusername"_n>();
  for (auto it = by_user.lower_bound(username.value);
       it != by_user.end() && it->username == username; ++it) {
    if (it->braname == braname) return true;
  }
  return false;
}

/// Участок можно удалить: ни одна программа на нём не держится, нет активных
/// расходов, заявлений на материальную помощь и невозвращённых средств
/// инициаторов, а в общем кошельке участка ничего не осталось.
inline void check_can_delete(eosio::name coopname, eosio::name braname) {
  eosio::check(!Marketplace::has_orders_at_branch(coopname, braname),
               "Кооперативный участок нельзя удалить: на нём есть заказы Стола заказов — завершите или отмените их");

  branch_expenses_index expenses(_branch, coopname.value);
  auto exp_by_branch = expenses.get_index<"bybranch"_n>();
  eosio::check(exp_by_branch.find(braname.value) == exp_by_branch.end(),
               "BRANCH_HAS_ACTIVE_EXPENSES: Кооперативный участок нельзя удалить: по нему есть незавершённые расходы — дождитесь их закрытия или отклонения");

  // Активные заявления на материальную помощь по участку проверяем по индексу
  // получателей (`byusername`) среди председателя и доверенных участка
  // (задача 99D-46): без полного чтения таблицы и без изменения индексов RAM.
  branch_index branches(_branch, coopname.value);
  auto bit = branches.find(braname.value);
  if (bit != branches.end()) {
    bool has_aid = has_active_aid_for_user(coopname, braname, bit->trustee);
    for (size_t i = 0; !has_aid && i < bit->trusted.size(); ++i) {
      has_aid = has_active_aid_for_user(coopname, braname, bit->trusted[i]);
    }
    eosio::check(!has_aid,
                 "BRANCH_HAS_ACTIVE_AIDS: Кооперативный участок нельзя удалить: по нему есть незавершённые заявления на материальную помощь — дождитесь их выплаты или отклонения");
  }

  eosio::check(!MarketInvest::has_unsettled_at_branch(coopname, braname),
               "BRANCH_HAS_INVESTMENTS: Кооперативный участок нельзя удалить: по нему есть невозвращённые средства инициаторов или незавершённые заявления на имущество — завершите расчёты с инициаторами");

  const eosio::asset common = Ledger2::get_user_available(coopname, ledger2_wallets::BRANCH_COMMON, braname);
  eosio::check(common.amount == 0,
               "Кооперативный участок нельзя удалить: в общем кошельке участка остаток " +
                 common.to_string() + " — распределите или израсходуйте его");
}

} // namespace Branch
