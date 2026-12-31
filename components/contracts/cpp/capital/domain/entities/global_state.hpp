#pragma once


#include "../../../lib/core/ram_payer.hpp"
#include <eosio/binary_extension.hpp>

using namespace eosio;
using std::string;

namespace Capital {

  /**
   * @brief Конфигурация контракта, управляемая пользователем.
   */
  // Значения по умолчанию держатся В СООТВЕТСТВИИ с defaultConfig бэкенда
  // (controller/src/extensions/capital/capital-extension.module.ts): именно он
  // задаёт конфигурацию кооперативу при онбординге, а эти значения работают
  // ровно до неё. Пока они расходились, кооператив без явной настройки жил по
  // другим правилам, чем показывал интерфейс.
  struct config {
    double coordinator_bonus_percent = 5;   ///< Процент премий координатора от инвестиций
    double expense_pool_percent = 100;         ///< Процент инвестиций в пул расходов
    uint32_t coordinator_invite_validity_days = 30; ///< Срок действия приглашения координатора (дней)
    uint32_t voting_period_in_days = 1;        ///< Период голосования в днях
    double authors_voting_percent = 62.8;      ///< Процент премий авторов для голосования
    double creators_voting_percent = 62.8;     ///< Процент премий создателей для голосования

    // Параметры геймификации
    double energy_decay_rate_per_day = 0.02;  ///< Скорость уменьшения энергии в день
    uint64_t level_depth_base = 100000000;     ///< Базовая сумма вкладов для уровня 1 (10000 RUB при точности рубля 4 знака: 10000 × 10^4)
    double level_growth_coefficient = 1.5;     ///< Коэффициент роста требований для следующих уровней (по умолчанию 1.5)
    double energy_gain_coefficient = 1.0;      ///< Множитель скорости набора уровней (по умолчанию 1.0 — вклад размером level_depth_base даёт ровно один уровень)
  };

  /**
   * @brief Таблица глобального состояния хранит общие данные контракта благороста.
   * @ingroup public_tables
   * @ingroup public_capital_tables

   * @par Область памяти (scope): _capital
   * @par Имя таблицы (table): state 
   */
  struct [[eosio::table, eosio::contract(CAPITAL)]] global_state {
    eosio::name coopname;                                ///< Имя кооператива
    asset global_available_invest_pool = asset(0, _root_govern_symbol); ///< Глобальный пул доступных для аллокации инвестиций в программу
    asset program_membership_funded = asset(0, _root_govern_symbol); ///< Общая сумма членских взносов по программе
    asset program_membership_available = asset(0, _root_govern_symbol); ///< Доступная сумма членских взносов по программе
    asset program_membership_distributed = asset(0, _root_govern_symbol); ///< Распределенная сумма членских взносов по программе
    double program_membership_cumulative_reward_per_share;               ///< Накопительное вознаграждение на долю в членских взносах

    config config;                                           ///< Управляемая конфигурация контракта

    // ВНИМАНИЕ: поля программных расходов добавлены ПОСЛЕ config и обёрнуты в
    // binary_extension. Поля в таблицу EOSIO можно дописывать только в ХВОСТ
    // struct и только через binary_extension — иначе ломается десериализация
    // уже записанного global_state. Инцидент 2026-06-16: эти поля были вставлены
    // перед config напрямую (без extension) и задеплоены на прод — таблица state
    // перестала читаться (get table → "Invalid symbol", action'ы падали на unpack).
    // Инвариант: оба поля материализуются вместе (всегда оба has_value или оба
    // пустые), чтобы порядок хвостовых extension оставался консистентным.
    eosio::binary_extension<asset> program_expense_pool;     ///< Доступная сумма программы под целевые расходы (без аллокации в проекты)
    eosio::binary_extension<asset> program_expense_reserved; ///< Сумма, зарезервированная под approved/authorized программные расходы
    // Версия одноразовых миграций таблицы state (добавлена в хвост struct через
    // binary_extension, после program_expense_*; материализуется вместе с ними).
    eosio::binary_extension<uint32_t> migration_version;     ///< Версия применённых одноразовых миграций состояния

    uint64_t primary_key() const { return coopname.value; }     ///< Первичный ключ (1)
  };

  typedef eosio::multi_index<"state"_n, global_state> global_state_table; ///< Таблица для хранения глобального состояния.

  
  

namespace State {

/**
  * @brief Значение binary_extension<asset> или ноль с символом @p sym.
  *
  * Поле ещё не материализовано (старая запись до program_expense_*) → ноль с @p sym.
  * Битая запись: материализованный asset с пустым/чужим символом и amount==0
  * (типичный след default-constructed asset() после инцидента 2026-06-16) → тоже ноль с @p sym.
  * Ненулевая сумма с чужим символом — ошибка данных, не маскируем.
  */
inline asset ext_or_zero(const eosio::binary_extension<asset>& v, const eosio::symbol& sym) {
  if (!v.has_value()) {
    return asset(0, sym);
  }
  const asset &a = v.value();
  if (a.symbol == sym) {
    return a;
  }
  eosio::check(a.amount == 0,
               "program_expense_* содержит ненулевую сумму с несовместимым символом");
  return asset(0, sym);
}

/**
  * @brief Обновляет глобальное состояние новыми значениями.
  *
  * Полное присваивание `s = gs` сохраняет битые program_expense_* (asset с пустым
  * символом). Нормализуем их через ext_or_zero, чтобы последующие invest/topup
  * сами лечили хвост binary_extension.
  */
inline void update_global_state(const global_state& gs){
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(gs.coopname.value);
  check(itr != global_state_inst.end(), "Глобальное состояние не найдено");
  const asset pool     = ext_or_zero(gs.program_expense_pool, _root_govern_symbol);
  const asset reserved = ext_or_zero(gs.program_expense_reserved, _root_govern_symbol);
  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto& s) {
      s = gs;
      s.program_expense_pool     = pool;
      s.program_expense_reserved = reserved;
  });
}
    
/**
  * @brief Получает текущее глобальное состояние.
  *
  * @return Текущее глобальное состояние.
  */
inline global_state get_global_state(name coopname) {
    global_state_table global_state_inst(_capital, _capital.value);
    auto itr = global_state_inst.find(coopname.value);
    eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
    return global_state(*itr);
}

/**
 * @brief Есть ли у кооператива глобальное состояние программы (настройка
 * Благороста проведена). До настройки распределения членских взносов не было
 * и начислений по CRPS нет.
 */
inline bool has_global_state(name coopname) {
  global_state_table global_state_inst(_capital, _capital.value);
  return global_state_inst.find(coopname.value) != global_state_inst.end();
}

/**
 * @brief Проверяет что контракт инициализирован.
 *
 * @param coopname Имя кооператива.
 */
inline void is_initialized(name coopname) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
}

/**
 * @brief Пополняет пул программных расходов на @p amount из общего пула инвестиций программы.
 *        Вызывается из action topupprogexp (председатель).
 */
inline void topup_program_expense_pool(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0, "Сумма пополнения должна быть положительной");
  eosio::check(amount.symbol == _root_govern_symbol, "Символ суммы пополнения должен совпадать с символом программы");
  eosio::check(itr->global_available_invest_pool >= amount,
               "Недостаточно свободных инвестиций программы для пополнения пула расходов");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    s.global_available_invest_pool -= amount;
    pool += amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Резервирует средства под approved/authorized программный расход:
 *        program_expense_pool -= amount, program_expense_reserved += amount.
 */
inline void reserve_program_expense(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0, "Сумма резерва должна быть положительной");
  eosio::check(ext_or_zero(itr->program_expense_pool, amount.symbol) >= amount,
               "Недостаточно средств в пуле программных расходов");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    pool     -= amount;
    reserved += amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Освобождает зарезервированное при отклонении программного расхода:
 *        program_expense_reserved -= amount, program_expense_pool += amount.
 */
inline void release_program_expense(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0, "Сумма освобождения должна быть положительной");
  eosio::check(ext_or_zero(itr->program_expense_reserved, amount.symbol) >= amount,
               "Зарезервированных программных расходов меньше указанной суммы");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    reserved -= amount;
    pool     += amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Окончательное списание программного расхода (callback onpgexpdone, CLOSED):
 *        program_expense_reserved -= amount. Деньги уже ушли через шасси expense,
 *        ledger2-проводки сделаны на payexp/reportexp/returnexp.
 */
inline void consume_program_expense(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0, "Сумма списания должна быть положительной");
  eosio::check(ext_or_zero(itr->program_expense_reserved, amount.symbol) >= amount,
               "Зарезервированных программных расходов меньше указанной суммы");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    reserved -= amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Прямое списание из свободного пула программных расходов — превышение
 *        факта над резервом при закрытии расхода с перерасходом (overspendexp
 *        в шасси выдал доплату из BLAGOROST_FUND сверх зарезервированного).
 */
inline void spend_program_expense_pool(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(), "Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0, "Сумма списания должна быть положительной");
  eosio::check(ext_or_zero(itr->program_expense_pool, amount.symbol) >= amount,
               "Недостаточно средств в пуле программных расходов для покрытия перерасхода — пополните пул (topupprogexp)");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    pool -= amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}
/**
 * @brief Возвращает неизрасходованный резерв программного расхода обратно
 *        в общий инвест-пул программы (C28-120):
 *        program_expense_reserved -= amount, global_available_invest_pool += amount.
 */
inline void return_program_expense_to_invest_pool(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(),
               "CAPITAL_NOT_INITIALIZED: Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0,
               "CAPITAL_PGEXP_RETURN_AMOUNT_INVALID: Сумма возврата в инвест-пул должна быть положительной");
  eosio::check(amount.symbol == _root_govern_symbol,
               "CAPITAL_PGEXP_SYMBOL_MISMATCH: Символ суммы возврата не совпадает с символом программы");
  eosio::check(ext_or_zero(itr->program_expense_reserved, amount.symbol) >= amount,
               "CAPITAL_PGEXP_RESERVED_INSUFFICIENT: Зарезервированных программных расходов меньше указанной суммы");

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    reserved -= amount;
    s.global_available_invest_pool += amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Резервирует дополнительную сумму @p deficit под перерасход программного
 *        расхода (C28-120): сначала забирает свободный остаток program_expense_pool,
 *        недостающую часть добирает из global_available_invest_pool.
 * @return Сумма, добранная из global_available_invest_pool (на неё требуется провести
 *         o.cap.pgtop в ledger2, чтобы пополнить кошелёк w.cap.pgexp).
 */
inline asset reserve_program_expense_overrun(eosio::name coopname, const asset &deficit) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(),
               "CAPITAL_NOT_INITIALIZED: Контракт не инициализирован");
  eosio::check(deficit.is_valid() && deficit.amount > 0,
               "CAPITAL_PGEXP_OVERRUN_AMOUNT_INVALID: Сумма добора перерасхода должна быть положительной");
  eosio::check(deficit.symbol == _root_govern_symbol,
               "CAPITAL_PGEXP_SYMBOL_MISMATCH: Символ суммы перерасхода не совпадает с символом программы");

  const asset free_pool = ext_or_zero(itr->program_expense_pool, deficit.symbol);
  const asset from_pool = free_pool >= deficit ? deficit : free_pool;
  const asset need_from_invest = deficit - from_pool;

  if (need_from_invest.amount > 0) {
    eosio::check(itr->global_available_invest_pool >= need_from_invest,
                 "CAPITAL_INVEST_POOL_INSUFFICIENT: Недостаточно свободных инвестиций программы для покрытия перерасхода");
  }

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, deficit.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, deficit.symbol);
    pool     -= from_pool;
    reserved += deficit;
    s.global_available_invest_pool -= need_from_invest;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });

  return need_from_invest;
}

/**
 * @brief Покрывает превышение факта над резервом при закрытии (fallback для
 *        заявок, по которым перерасход уже прошёл до обновления контракта).
 */
inline void cover_program_expense_excess(eosio::name coopname, const asset &excess) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(),
               "CAPITAL_NOT_INITIALIZED: Контракт не инициализирован");
  eosio::check(excess.is_valid() && excess.amount > 0,
               "CAPITAL_PGEXP_OVERRUN_AMOUNT_INVALID: Сумма превышения должна быть положительной");

  const asset free_pool = ext_or_zero(itr->program_expense_pool, excess.symbol);
  const asset from_pool = free_pool >= excess ? excess : free_pool;
  const asset need_from_invest = excess - from_pool;

  if (need_from_invest.amount > 0) {
    eosio::check(itr->global_available_invest_pool >= need_from_invest,
                 "CAPITAL_INVEST_POOL_INSUFFICIENT: Недостаточно свободных инвестиций программы для покрытия перерасхода");
  }

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, excess.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, excess.symbol);
    pool -= from_pool;
    s.global_available_invest_pool -= need_from_invest;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

/**
 * @brief Списывает @p amount из global_available_invest_pool при трансляции
 *        паевого взноса из ЦПП «Благорост» в ЦПП «Цифровой Кошелёк» (wthshare).
 *
 * Возврат паевого взноса деньгами обеспечен свободным инвестиционным пулом
 * программы (0C1-34), поэтому при трансляции w.cap.blago → w.wal.share пул
 * уменьшается на ту же сумму.
 */
inline void spend_invest_pool_for_share_transfer(eosio::name coopname, const asset &amount) {
  global_state_table global_state_inst(_capital, _capital.value);
  auto itr = global_state_inst.find(coopname.value);
  eosio::check(itr != global_state_inst.end(),
               "CAPITAL_NOT_INITIALIZED: Контракт не инициализирован");
  eosio::check(amount.is_valid() && amount.amount > 0 && amount.symbol == _root_govern_symbol,
               "CAPITAL_SHARE_AMOUNT_INVALID: Сумма трансляции паевого взноса указывается в символе кооператива и больше нуля");
  eosio::check(itr->global_available_invest_pool >= amount,
               std::string{"CAPITAL_INVEST_POOL_INSUFFICIENT: Недостаточно средств в инвестиционном пуле программы: доступно "} +
                 itr->global_available_invest_pool.to_string() + ", указано " + amount.to_string());

  global_state_inst.modify(itr, RamPayer::of(global_state_inst), [&](auto &s) {
    asset pool     = ext_or_zero(s.program_expense_pool, amount.symbol);
    asset reserved = ext_or_zero(s.program_expense_reserved, amount.symbol);
    s.global_available_invest_pool -= amount;
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
  });
}

}// namespace State

}// namespace Capital

// Плательщик за оперативную память строк таблицы — правило в lib/core/ram_payer.hpp.
RAM_PAYER_CLASS(Capital::global_state, contract);
