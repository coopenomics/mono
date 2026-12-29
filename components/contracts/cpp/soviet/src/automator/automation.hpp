#pragma once

/**
 * Вспомогательные функции робота решений совета.
 *
 * Робот голосует и подписывает протоколы от имени членов совета ключом отдельного
 * разрешения их аккаунта. Две проверки ниже держат это юридически чистым:
 *  - хэш голоса жёстко привязан к конкретному голосу, подпись нельзя переиспользовать;
 *  - ключ подписи обязан принадлежать заявленному разрешению аккаунта члена совета,
 *    и если это не active, то по этому типу решения должна быть включена автоматизация.
 */
namespace Automation {

/**
 * @brief Хэш, который подписывает член совета при голосовании
 *
 * Строка «<действие>:<кооператив>:<номер решения>:<секунды подписи>». Подпись над
 * ним нельзя переиспользовать для другого решения, другого кооператива или голоса
 * противоположного знака. Тот же формат считает SDK (Classes.Vote).
 */
inline checksum256 vote_digest(eosio::name action, eosio::name coopname, uint64_t decision_id, eosio::time_point_sec signed_at) {
  std::string payload = action.to_string() + ":" + coopname.to_string() + ":" + std::to_string(decision_id) + ":" +
                        std::to_string(signed_at.sec_since_epoch());
  return eosio::sha256(payload.data(), payload.size());
}

/** Что именно подписывает член совета: голос, протокол или одобрение председателя. */
enum class Kind { vote, authorize, approve };

/**
 * @brief Проверка делегирования роботу в таблице automator
 *
 * Проверяет наличие записи, совпадение имени разрешения, срок действия и
 * наличие типа действия в соответствующем списке делегирования.
 */
inline automator get_valid_delegation_or_fail(eosio::name coopname, eosio::name member, eosio::name permission) {
  automator_index automator(_soviet, coopname.value);
  auto by_member = automator.get_index<"bymember"_n>();
  auto autom = by_member.find(member.value);

  eosio::check(autom != by_member.end(), "Автоматизация решений для члена совета не включена");
  eosio::check(autom->permission_name == permission, "Разрешение не совпадает с разрешением робота в реестре автоматизаций");
  eosio::check(!autom->is_expired(), "Срок действия автоматизации истёк");
  return *autom;
}

inline void verify_delegation(eosio::name coopname, eosio::name member, eosio::name permission, eosio::name action_type,
                              Kind kind) {
  auto autom = get_valid_delegation_or_fail(coopname, member, permission);

  if (kind == Kind::vote) {
    eosio::check(autom.allows_vote(action_type), "Голосование по этому типу решения роботу не делегировано");
  } else if (kind == Kind::authorize) {
    eosio::check(autom.allows_authorize(action_type), "Подпись протокола по этому типу решения роботу не делегирована");
  } else {
    eosio::check(autom.allows_approve(action_type),
                 "SOVIET_APPROVE_NOT_DELEGATED: Автоматическое одобрение этого типа роботу не делегировано");
  }
}

/**
 * @brief Проверка делегирования голоса роботу с учётом знака и режима повтора
 *
 * Голос «за» разрешён либо по списку vote_types (робот голосует сразу), либо
 * повтором за членом совета, который уже проголосовал «за» по этому решению.
 * Голос «против» разрешён только повтором за членом совета, который уже
 * проголосовал «против»: списка «за» для этого недостаточно.
 */
inline void verify_vote_delegation(eosio::name coopname, eosio::name member, eosio::name permission,
                                   eosio::name decision_type, bool support, const decision &row) {
  auto autom = get_valid_delegation_or_fail(coopname, member, permission);

  if (support &&
      std::find(autom.vote_types.begin(), autom.vote_types.end(), decision_type) != autom.vote_types.end()) {
    return;
  }

  const follow_rule* rule = nullptr;
  for (const auto& item : autom.follow_rules) {
    if (item.decision_type == decision_type) {
      rule = &item;
      break;
    }
  }
  eosio::check(rule != nullptr,
               support
                 ? "SOVIET_VOTE_DELEGATION_NOT_ALLOWED: Голос «за» по этому типу решения роботу не делегирован"
                 : "SOVIET_VOTE_AGAINST_NOT_DELEGATED: Голос «против» роботу делегирован только повтором за членом совета");

  const auto& votes = support ? row.votes_for : row.votes_against;
  eosio::check(std::find(votes.begin(), votes.end(), rule->follow) != votes.end(),
               support
                 ? "SOVIET_VOTE_FOLLOW_NOT_CAST: Ведомый член совета ещё не проголосовал «за» по этому решению"
                 : "SOVIET_VOTE_FOLLOW_NOT_CAST: Ведомый член совета ещё не проголосовал «против» по этому решению");
}

inline void verify_vote_signature(eosio::name coopname, eosio::name member, eosio::name permission,
                                  eosio::name decision_type, bool support, const decision& row,
                                  const checksum256& signed_hash, const eosio::signature& signature,
                                  const eosio::public_key& public_key) {
  eosio::check(permission != ""_n, "Не указано разрешение, которым подписан голос");

  if (permission != "active"_n) {
    verify_vote_delegation(coopname, member, permission, decision_type, support, row);
  }

  eosio::assert_recover_key_account(signed_hash, signature, public_key, member, permission);
}

/**
 * @brief Проверка, что подпись сделана ключом указанного разрешения аккаунта члена совета
 *
 * active — ручная подпись, ограничений нет. Любое другое разрешение — подпись
 * робота: запись в реестре автоматизаций обязана существовать, совпадать по имени
 * разрешения, не быть просроченной и содержать тип решения/одобрения в нужном списке.
 * Принадлежность ключа разрешению проверяет интринзик ноды
 * assert_recover_key_account, поэтому чужим ключом подписать нельзя даже при
 * включённой автоматизации.
 */
inline void verify_member_signature(eosio::name coopname, eosio::name member, eosio::name permission, eosio::name decision_type,
                                    Kind kind, const checksum256& signed_hash, const eosio::signature& signature,
                                    const eosio::public_key& public_key) {
  eosio::check(permission != ""_n, "Не указано разрешение, которым подписан голос");

  if (permission != "active"_n) {
    verify_delegation(coopname, member, permission, decision_type, kind);
  }

  eosio::assert_recover_key_account(signed_hash, signature, public_key, member, permission);
}

}  // namespace Automation
