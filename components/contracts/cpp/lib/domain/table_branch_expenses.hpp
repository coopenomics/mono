#pragma once


#include "../core/ram_payer.hpp"
#include <eosio/asset.hpp>
#include <eosio/binary_extension.hpp>
#include <eosio/crypto.hpp>
#include <eosio/eosio.hpp>

#include "../consts.hpp"

/**
 * @brief Расход кооперативного участка, поданный в шасси расходов
 * (requirement b6 «Экономика КУ»; процесс p.brn.spend).
 *
 * Участок — инициатор расхода: при подаче служебной записки сумма уходит из
 * общего кошелька участка в пул расходов (o.brn.expfnd), а сама записка
 * дальше живёт в шасси расходов — решение совета, оплата по реквизитам либо
 * аванс под отчёт, отчёт с чеками, закрытие. Эта запись хранит то, чего
 * шасси не знает: какому участку принадлежат выделенные средства и сколько
 * их было выделено.
 *
 * Запись живёт ТОЛЬКО пока расход не завершён (наличие записи = расход в
 * работе). На терминальном переходе шасси вызывает `branch::onexpdone`:
 * неизрасходованный остаток возвращается в общий кошелёк участка
 * (o.brn.expunf), запись стирается из RAM, история — в журнале действий.
 *
 * scope = coopname; primary_key = id; уникальность по hash через `byhash` —
 * этот hash совпадает с идентификатором служебной записки в шасси расходов.
 *
 * @ingroup public_tables
 * @ingroup public_branch_tables
 * @par table: expenses
 */
struct [[eosio::table, eosio::contract(BRANCH)]] branch_expense {
  uint64_t           id;        ///< суррогатный ключ (scope coopname)
  eosio::checksum256 hash;      ///< идентификатор расхода (= proposal_hash в шасси расходов)
  eosio::name        braname;   ///< кооперативный участок — владелец средств
  eosio::name        creator;   ///< кто подал служебную записку
  eosio::asset       amount;    ///< сумма, выделенная под расход в пул расходов
  /// Источник средств расхода (задача 99D-28): пул расходов участка
  /// `w.brn.expns` (из общего кошелька) или пул средств инициаторов
  /// `w.mkt.ipool`. Пусто у записей до 99D-28 — общий кошелёк участка.
  eosio::binary_extension<eosio::name> source;
  /// Сумма, выделенная из средств инициаторов (`w.mkt.ipool`) при составной или
  /// чисто инициаторской оплате (задача 99D-46). Остаток `amount - invest_amount`
  /// выделен из общего кошелька участка (`w.brn.expns`). Пусто у записей до
  /// 99D-46: при source == w.mkt.ipool равно amount, иначе 0.
  eosio::binary_extension<eosio::asset> invest_amount;

  eosio::asset invest_part(eosio::name invest_pool) const {
    if (invest_amount.has_value() && invest_amount.value().is_valid()) {
      return invest_amount.value();
    }
    if (source.has_value() && source.value() == invest_pool) {
      return amount;
    }
    return eosio::asset(0, amount.symbol);
  }

  eosio::asset common_part(eosio::name invest_pool) const {
    return amount - invest_part(invest_pool);
  }

  uint64_t primary_key() const { return id; }
  eosio::checksum256 by_hash() const { return hash; }
  uint64_t by_branch() const { return braname.value; }
};

typedef eosio::multi_index<
    "expenses"_n, branch_expense,
    eosio::indexed_by<"byhash"_n, eosio::const_mem_fun<branch_expense, eosio::checksum256, &branch_expense::by_hash>>,
    eosio::indexed_by<"bybranch"_n, eosio::const_mem_fun<branch_expense, uint64_t, &branch_expense::by_branch>>>
    branch_expenses_index;

// Плательщик за оперативную память строк таблицы — правило в lib/core/ram_payer.hpp.
RAM_PAYER_CLASS(branch_expense, cooperative);
