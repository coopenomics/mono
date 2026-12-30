#pragma once

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

#include <eosio/asset.hpp>
#include <eosio/contract.hpp>
#include <eosio/crypto.hpp>
#include <eosio/eosio.hpp>
#include <eosio/multi_index.hpp>
#include <eosio/system.hpp>
#include <eosio/time.hpp>

#include "../lib/index.hpp"
#include "../lib/core/intercoop/decay.hpp"
#include "../lib/core/intercoop/ledger_hash.hpp"
#include "../lib/core/ledger2/ledger2.hpp"

using namespace eosio;
using namespace Intercoop;

/**
 * \defgroup public_intercoop Контракт INTERCOOP
 * \ingroup public_contracts
 * \brief Он-чейн фундамент Федерации цифровых кооперативов v4.0.
 *
 * Ведёт единую компактную таблицу активных рёбер `links` (scope = coopname,
 * бюджет ≤ 500 байт RAM на ребро, 0 таблиц истории, 0 циклов по таблице):
 *  - управление жизненным циклом связи через решения Советов (`iclink`,
 *    `icpause`, `icresume`, `icsuspend`), техническая деградация (`setdegraded`),
 *    подключение приложений на Уровне 2 (`enableapp`), закрытие ребра (`closelink`);
 *  - симметричная двусторонняя книга обязательств (`recordoblg`), проверка
 *    лимита открытого сальдо (`0` = предоплата, `> 0` = клиринг), бегущий
 *    контрольный хэш H_n по каноническому ASCII JCS (RFC 8785);
 *  - целочисленный пересчёт экспоненциального затухания веса клиринга W_clear
 *    в fixed-point Q32 (`tickdecay`, строго одно ребро за вызов);
 *  - интеграция с `ledger2` (`w.ico.clear` на счёте 76 с ExitWalletPolicy::BLOCKER,
 *    `o.ico.fund`, `o.ico.debt`, `o.ico.offset`, `o.ico.settle`, `o.ico.pay`, `o.ico.recv`).
 *
 * Все отказы контракта возвращают структурированный код `INTERCOOP_<ПРИЧИНА>: <текст>`.
 */

/** \defgroup public_intercoop_actions Действия intercoop \ingroup public_intercoop */
/** \defgroup public_intercoop_tables  Таблицы intercoop  \ingroup public_intercoop */

namespace Intercoop {

/// Поиск активного кооператива с кодом отказа INTERCOOP_COOP_NOT_ACTIVE.
inline void require_active_coop(eosio::name coopname) {
  cooperatives2_index coops(_registrator, _registrator.value);
  auto it = coops.find(coopname.value);
  eosio::check(it != coops.end() && it->is_cooperative &&
               it->status.has_value() && it->status.value() == "active"_n,
               "INTERCOOP_COOP_NOT_ACTIVE: Кооператив не найден или не активен");
}

/// Проверка подписанного документа с кодом отказа INTERCOOP_DOCUMENT_REQUIRED.
/// Если указан signer, документ обязан содержать подпись этого аккаунта и его ключом.
inline void require_signed_document(const document2& doc, eosio::name signer = eosio::name{}) {
  eosio::check(!is_empty_document(doc),
               "INTERCOOP_DOCUMENT_REQUIRED: Отсутствует обязательный подписанный документ");
  if (signer.value != 0) {
    verify_document_or_fail(doc, {signer});
    verify_signer_keys_or_fail(doc, signer);
  } else {
    verify_document_or_fail(doc);
  }
}

/// Поиск ребра в таблице links за O(1) с полной 256-битной проверкой edge_key.
inline links_index::const_iterator find_link_or_fail(const links_index& links,
                                                     const eosio::checksum256& edge_key) {
  const uint64_t id = edge_id_of(edge_key);
  auto it = links.find(id);
  eosio::check(it != links.end() && it->edge_key == edge_key,
               "INTERCOOP_LINK_NOT_FOUND: Федеративная связь с указанным ключом ребра не найдена");
  return it;
}

/// Ленивый пересчёт экспоненциального затухания W_clear до момента now.
inline void apply_lazy_decay(link& row, eosio::time_point_sec now) {
  const uint32_t prev_ts = row.decay_updated_at.sec_since_epoch();
  const uint32_t curr_ts = now.sec_since_epoch();
  if (curr_ts > prev_ts) {
    const uint64_t dt = static_cast<uint64_t>(curr_ts - prev_ts);
    row.decayed_clearing_vol = decay_apply(row.decayed_clearing_vol, dt, DEFAULT_HALF_LIFE_SEC);
    row.decay_updated_at = now;
  }
}

/// Проверка, что приложение подключено на ребре (Уровень 2).
inline bool is_app_enabled(const link& row, eosio::name app) {
  return std::find(row.enabled_apps.begin(), row.enabled_apps.end(), app) != row.enabled_apps.end();
}

/// Общая проверка статуса и документа перед постановкой повестки Совета на существующее ребро.
inline void validate_governance_proposal(eosio::name coopname,
                                         eosio::name username,
                                         const eosio::checksum256& edge_key,
                                         const document2& statement,
                                         bool (*status_allowed)(uint8_t),
                                         const char* status_detail) {
  require_auth(coopname);
  require_active_coop(coopname);
  require_signed_document(statement, username);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);
  eosio::check(status_allowed(it->status),
               std::string("INTERCOOP_INVALID_LINK_STATUS: ") + status_detail);
}

/// Общий коллбэк Совета для смены статуса ребра (cfmpause / cfmresume / cfmsusp).
inline void confirm_governance_status(eosio::name coopname,
                                      const eosio::checksum256& edge_key,
                                      const document2& authorization,
                                      bool (*status_allowed)(uint8_t),
                                      LinkStatus target_status,
                                      const char* status_detail) {
  require_auth(_soviet);
  eosio::check(!is_empty_document(authorization),
               "INTERCOOP_DOCUMENT_REQUIRED: Отсутствует протокол решения совета");
  verify_document_or_fail(authorization);

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);
  eosio::check(status_allowed(it->status),
               std::string("INTERCOOP_INVALID_LINK_STATUS: ") + status_detail);

  links.modify(it, RamPayer::of(links, coopname), [&](auto& l) {
    l.status = static_cast<uint8_t>(target_status);
  });
}

} // namespace Intercoop

class [[eosio::contract(INTERCOOP)]] intercoop : public coop_contract {
public:
  intercoop(eosio::name receiver, eosio::name code, eosio::datastream<const char*> ds)
      : coop_contract(receiver, code, ds) {}

  // ── Управление связью (p.ico.link) ─────────────────────────────────────

  /**
   * @brief Предложить установление федеративной связи и вынести вопрос в Совет (iclink).
   * URL-параметры endpoint_url и peer_rpc_url не хранятся в RAM (остаются в action trace).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void proposelink(eosio::name coopname,
                                     eosio::name username,
                                     eosio::checksum256 peer_chain_id,
                                     eosio::name peer_account,
                                     uint8_t manifest_mode,
                                     eosio::checksum256 manifest_hash,
                                     uint16_t protocol_min,
                                     uint16_t protocol_max,
                                     eosio::asset open_balance_limit,
                                     document2 statement,
                                     std::string endpoint_url,
                                     std::string peer_rpc_url);

  /**
   * @brief Коллбэк Совета: утверждение федеративной связи (PROPOSED → ACTIVE).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void cfmlink(eosio::name coopname,
                                 eosio::checksum256 hash,
                                 document2 authorization);

  /**
   * @brief Коллбэк Совета: отклонение предложения связи (удаление строки PROPOSED).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void declink(eosio::name coopname,
                                 eosio::checksum256 hash,
                                 std::string reason);

  /**
   * @brief Подключить аттестованное приложение на активном ребре (Уровень 2).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void enableapp(eosio::name coopname,
                                   eosio::checksum256 edge_key,
                                   eosio::name app);

  /**
   * @brief Вынести на Совет временную паузу связи (icpause).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void proposepause(eosio::name coopname,
                                      eosio::name username,
                                      eosio::checksum256 edge_key,
                                      document2 statement);

  /**
   * @brief Коллбэк Совета: перевести связь в PAUSED.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void cfmpause(eosio::name coopname,
                                  eosio::checksum256 hash,
                                  document2 authorization);

  /**
   * @brief Вынести на Совет возобновление связи после паузы (icresume).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void proposeresume(eosio::name coopname,
                                       eosio::name username,
                                       eosio::checksum256 edge_key,
                                       document2 statement);

  /**
   * @brief Коллбэк Совета: возобновить связь (PAUSED → ACTIVE).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void cfmresume(eosio::name coopname,
                                   eosio::checksum256 hash,
                                   document2 authorization);

  /**
   * @brief Вынести на Совет окончательный выход из связи (icsuspend).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void proposesusp(eosio::name coopname,
                                     eosio::name username,
                                     eosio::checksum256 edge_key,
                                     document2 statement);

  /**
   * @brief Коллбэк Совета: перевести связь в SUSPENDED.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void cfmsusp(eosio::name coopname,
                                 eosio::checksum256 hash,
                                 document2 authorization);

  /**
   * @brief Общий коллбэк Совета при отклонении повесток icpause / icresume / icsuspend.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void declgov(eosio::name coopname,
                                 eosio::checksum256 hash,
                                 std::string reason);

  /**
   * @brief Технический перевод ребра в DEGRADED или возврат из DEGRADED в ACTIVE.
   * Не может менять статусы PAUSED или SUSPENDED (требуют решения Совета).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void setdegraded(eosio::name coopname,
                                     eosio::checksum256 edge_key,
                                     bool degraded,
                                     std::string reason_code);

  /**
   * @brief Окончательное закрытие связи (SUSPENDED → удаление строки из RAM).
   * Требует нулевых сальдо (включая w.ico.clear) и подписанного финального Акта сверки.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void closelink(eosio::name coopname,
                                   eosio::checksum256 edge_key);

  // ── Клиринг и взаимозачёт (p.ico.clear) ────────────────────────────────

  /**
   * @brief Записать обязательство в двустороннюю книгу ребра, проверить лимит
   *        открытого сальдо и пересчитать симметричный бегущий хэш H_n (ASCII JCS).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void recordoblg(eosio::name coopname,
                                    eosio::checksum256 edge_key,
                                    uint8_t direction,
                                    eosio::name app,
                                    eosio::asset amount,
                                    eosio::checksum256 op_ref,
                                    eosio::checksum256 doc_hash,
                                    uint64_t seq,
                                    eosio::checksum256 self_chain_id,
                                    eosio::checksum256 expected_chain_hash);

  /**
   * @brief Профинансировать главный паевой кошелёк партнёра в пределах
   *        клирингового лимита ребра (ledger2: o.ico.fund + o.ico.debt).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void fundclearing(eosio::name coopname,
                                      eosio::checksum256 edge_key,
                                      eosio::asset amount,
                                      eosio::checksum256 process_hash);

  /**
   * @brief Поштучный пересчёт затухания веса клиринга W_clear для одного ребра.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void tickdecay(eosio::name coopname,
                                   eosio::checksum256 edge_key);

  /**
   * @brief Зафиксировать двусторонний Акт сверки, провести зачёт встречных
   *        обязательств (o.ico.offset) и пополнить вес клиринга W_clear.
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void reconcile(eosio::name coopname,
                                   eosio::checksum256 edge_key,
                                   eosio::checksum256 expected_ledger_hash,
                                   eosio::checksum256 reconcile_act_hash,
                                   document2 reconcile_act);

  /**
   * @brief Подтвердить банковское погашение нетто-остатка по ребру
   *        (ledger2: o.ico.settle / o.ico.recv / o.ico.pay).
   * @ingroup public_intercoop_actions
   */
  [[eosio::action]] void settle(eosio::name coopname,
                                eosio::checksum256 edge_key,
                                uint8_t direction,
                                eosio::asset amount,
                                eosio::checksum256 settlement_hash);

  /// Очистка отработавших записей по правилам контракта (lib/core/cleanup.hpp).
  [[eosio::action]] void cleanup();
};
