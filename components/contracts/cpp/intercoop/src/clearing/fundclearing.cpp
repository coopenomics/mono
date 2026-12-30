/**
 * @brief Клиринговое финансирование главного паевого кошелька партнёра (ledger2).
 *
 * Работает только в клиринговом режиме (`open_balance_limit > 0`) на активном
 * ребре для кооператива-партнёра, являющегося действующим пайщиком-организацией.
 * Проводит две атомарные ноги в ledger2 под единым `process_hash`:
 *  1. `o.ico.fund` (ISSUE → `w.wal.share`, Дт 76 / Кт 80) — пополняет главный
 *     паевой кошелёк организации-партнёра для последующей трансляции в программу;
 *  2. `o.ico.debt` (ISSUE → `w.ico.clear`, без повторной проводки) — фиксирует
 *     клиринговое обязательство партнёра на счёте 76 и блокирует его выход
 *     через `ExitWalletPolicy::BLOCKER` до обнуления сальдо и Акта сверки.
 *
 * @note Авторизация требуется от аккаунта: @p coopname.
 */
void intercoop::fundclearing(eosio::name coopname,
                             eosio::checksum256 edge_key,
                             eosio::asset amount,
                             eosio::checksum256 process_hash) {
  require_auth(coopname);
  require_active_coop(coopname);

  eosio::check(amount.is_valid() && amount.amount > 0,
               "INTERCOOP_INVALID_AMOUNT: Сумма клирингового финансирования должна быть положительной");
  eosio::check(process_hash != checksum256{},
               "INTERCOOP_INVALID_OP_REF: Пустой хэш процесса клирингового финансирования");

  links_index links(_intercoop, coopname.value);
  auto it = find_link_or_fail(links, edge_key);

  eosio::check(it->status == static_cast<uint8_t>(LinkStatus::ACTIVE),
               "INTERCOOP_LINK_NOT_ACTIVE: Клиринговое финансирование доступно только на активном ребре");
  eosio::check(amount.symbol == it->open_balance_limit.symbol && amount.symbol == _root_govern_symbol,
               "INTERCOOP_CURRENCY_MISMATCH: Валюта финансирования должна совпадать с учётной валютой ребра и ledger2");
  eosio::check(it->open_balance_limit.amount > 0,
               "INTERCOOP_EDGE_LIMIT_EXCEEDED: При нулевом лимите действует режим предоплаты, клиринговое финансирование запрещено");
  eosio::check(is_valid_participant(coopname, it->peer_account),
               "INTERCOOP_MEMBERSHIP_REQUIRED: Кооператив-партнёр не является действующим пайщиком кооператива");

  const eosio::asset current_clear =
    Ledger2::get_user_available(coopname, ledger2_wallets::INTERCOOP_CLEARING, it->peer_account);
  eosio::check(current_clear.amount <= it->open_balance_limit.amount &&
               amount.amount <= it->open_balance_limit.amount - current_clear.amount,
               "INTERCOOP_EDGE_LIMIT_EXCEEDED: Превышен клиринговый лимит финансирования по ребру");

  Ledger2::apply(
    _intercoop,
    coopname,
    operations::intercoop::FUND_CLEARING,
    processes::intercoop::CLEARING,
    amount,
    it->peer_account,
    process_hash,
    "Клиринговое финансирование паевого кошелька кооператива-партнёра, peer=" + it->peer_account.to_string()
  );

  Ledger2::apply(
    _intercoop,
    coopname,
    operations::intercoop::TRACK_DEBT,
    processes::intercoop::CLEARING,
    amount,
    it->peer_account,
    process_hash,
    "Учёт клирингового обязательства кооператива-партнёра, peer=" + it->peer_account.to_string()
  );
}
