#pragma once

#include <cstdint>
#include <vector>

#include <eosio/asset.hpp>
#include <eosio/crypto.hpp>
#include <eosio/eosio.hpp>
#include <eosio/time.hpp>

#include "../consts.hpp"
#include "../core/ram_payer.hpp"

namespace Intercoop {

using namespace eosio;

/// Статус федеративной связи (ребра) в таблице intercoop::links.
enum class LinkStatus : uint8_t {
  PROPOSED  = 0, ///< Предложена на рассмотрение Совета (iclink)
  ACTIVE    = 1, ///< Активна — принимает новые операции и репликацию
  DEGRADED  = 2, ///< Деградирована технически (аттестация / недоступность / DoS)
  PAUSED    = 3, ///< Временная пауза по решению Совета (icpause; 115-ФЗ и пр.)
  SUSPENDED = 4, ///< Окончательный выход по решению Совета (icsuspend); доведение открытых операций
  CLOSED    = 5, ///< Закрыта (используется в оффчейн-проекции; в цепи строка стирается на closelink)
};

/// Режим аттестации стандартов на ребре.
enum class ManifestMode : uint8_t {
  ANO_SIGNED    = 0, ///< Единый подписанный манифест совместимости АНО
  PINNED_CUSTOM = 1, ///< Парно закреплённый собственный манифест (совпадающий SHA-256)
};

/// Направление обязательства / банковского погашения по ребру.
enum class ObligationDirection : uint8_t {
  OUTBOUND = 0, ///< Исходящее: наш кооператив должен партнёру
  INBOUND  = 1, ///< Входящее: кооператив-партнёр должен нам
};

/// Верхний предел подключённых приложений на одном ребре (гарантия бюджета RAM ≤ 500 Б).
/// Расчёт по billable_size_v<key_value_object> в COOPOS/Leap:
///   108 Б (метаданные строки первичного индекса) + 255 Б (поля) + 8 * K Б (enabled_apps)
///   При K = 0: 363 Б; при K = 1: 371 Б; при K = 16: 491 Б ≤ 500 Б.
inline constexpr size_t MAX_ENABLED_APPS = 16;

/**
 * @brief Агрегатная запись активного ребра федерации (scope = coopname).
 *
 * Бюджет RAM: ≤ 500 байт на одно активное ребро (NFR14).
 * Первичный ключ `id` вычисляется детерминированно как первые 64 бита `edge_key`
 * (`edge_id_of(edge_key)`), что даёт O(1)-поиск по `edge_key` без вторичных
 * индексов (`index256` стоил бы +152 Б, `index64` +128 Б и вывел бы строку за
 * пределы 500 Б). При каждом доступе контракт проверяет полное 256-битное
 * совпадение `row.edge_key == edge_key`. Фильтрацию по статусу ведёт
 * PostgreSQL-проекция `intercoop_links` (в контракте 0 циклов по `links`).
 *
 * @ingroup public_intercoop_tables
 */
struct [[eosio::table, eosio::contract(INTERCOOP)]] link {
  uint64_t                 id;                    ///< первичный ключ: edge_id_of(edge_key)
  eosio::checksum256       edge_key;              ///< sha256(peer_chain_id_lower + ":" + peer_account)
  eosio::checksum256       peer_chain_id;         ///< chain_id подсети COOPOS партнёра
  eosio::name              peer_account;          ///< имя аккаунта кооператива-партнёра в его подсети
  uint8_t                  status;                ///< LinkStatus (0..5)
  uint8_t                  manifest_mode;         ///< ManifestMode (0=ANO_SIGNED, 1=PINNED_CUSTOM)
  eosio::checksum256       manifest_hash;         ///< SHA-256 манифеста совместимости
  uint16_t                 protocol_min;          ///< минимальная поддерживаемая мажорная версия протокола
  uint16_t                 protocol_max;          ///< максимальная поддерживаемая мажорная версия протокола
  eosio::asset             outbound_balance;      ///< накопленные обязательства в пользу партнёра
  eosio::asset             inbound_balance;       ///< накопленные обязательства партнёра в нашу пользу
  eosio::asset             open_balance_limit;    ///< предел открытого нетто-сальдо (0 = режим предоплаты)
  uint64_t                 decayed_clearing_vol;  ///< затухающий вес клиринга W_clear (в минорных единицах)
  eosio::time_point_sec    decay_updated_at;      ///< отметка времени последнего пересчёта затухания
  eosio::checksum256       ledger_chain_hash;     ///< бегущий контрольный хэш H_n книги ребра
  uint64_t                 ledger_seq;            ///< порядковый номер последней записи n
  eosio::checksum256       last_reconcile_hash;   ///< хэш последнего подписанного Акта сверки
  eosio::time_point_sec    last_reconcile_at;     ///< время фиксации последнего Акта сверки
  std::vector<eosio::name> enabled_apps;          ///< приложения, подключённые на Уровне 2

  uint64_t primary_key() const { return id; }
};

typedef eosio::multi_index<"links"_n, link> links_index;

} // namespace Intercoop

// Плательщик за оперативную память строк таблицы — правило в lib/core/ram_payer.hpp.
RAM_PAYER_CLASS(Intercoop::link, contract);
