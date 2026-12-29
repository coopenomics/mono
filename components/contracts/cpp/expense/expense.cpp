// expense.cpp — шасси расходов (первый потребитель: Благорост).
//
// Принцип: контракт-владелец расходных операций, агностичен к программе-источнику.
// Кошелёк-пул приходит в createexp параметром source_wallet; ledger2-коды всех
// операций жизненного цикла выводятся из него через EXPENSE_OPERATION_SETS
// (фабричная настройка — подключение нового пула не меняет этот контракт).
// Механика оплаты per-item (ADVANCE | DIRECT) выбирает код внутри набора;
// callback-handler сохраняется как переменная.

#include "expense.hpp"

namespace D = ExpenseDomain;

// ── helpers ──────────────────────────────────────────────────────────────────

namespace {

asset zero_like(const asset& a) { return asset{0, a.symbol}; }

asset sum_planned(const std::vector<D::item>& items) {
  if (items.empty()) return asset{0, eosio::symbol{"RUB", 4}};
  asset total = zero_like(items.front().planned_amount);
  for (const auto& it : items) total += it.planned_amount;
  return total;
}

// Строки служебной записки адресуются действиями по item_hash: повтор хэша
// внутри одной СЗ сделал бы выбор строки неоднозначным (один payexp/отчёт
// задел бы несколько строк при одной проводке ledger2), поэтому дубли запрещены.
void ensure_unique_item_hashes(const std::vector<D::item>& items) {
  for (size_t i = 0; i < items.size(); ++i) {
    for (size_t j = i + 1; j < items.size(); ++j) {
      eosio::check(items[i].item_hash != items[j].item_hash,
                   "EXPENSES_DUPLICATE_ITEM_HASH: В служебной записке несколько строк с одинаковым item_hash");
    }
  }
}

// Действия по строке требуют ровно одного совпадения item_hash: в уже созданных
// записях (до запрета дублей) повтор тоже должен быть отклонён, а не выбран молча.
void ensure_single_item_match(const std::vector<D::item>& items, const eosio::checksum256& item_hash) {
  uint32_t matches = 0;
  for (const auto& item : items) {
    if (item.item_hash == item_hash) {
      ++matches;
      eosio::check(matches == 1,
                   "EXPENSES_DUPLICATE_ITEM_HASH: В служебной записке несколько строк с одинаковым item_hash");
    }
  }
}

// Набор ledger2-кодов операций шасси по кошельку-источнику СЗ. Один источник =
// один набор (EXPENSE_OPERATION_SETS в ledger2) — в коде expense нет
// захардкоженных operation_code, контракт настраивается на любой пул.
const ExpenseOperationSet& expense_ops_for(eosio::name source_wallet) {
  const auto* set = find_expense_operation_set(source_wallet);
  eosio::check(set != nullptr,
               "Для кошелька-источника не настроен набор операций шасси расходов (EXPENSE_OPERATION_SETS)");
  return *set;
}

D::proposals_index get_proposals(eosio::name self, eosio::name coopname) {
  return D::proposals_index(self, coopname.value);
}

auto find_proposal(D::proposals_index& tbl, const eosio::checksum256& proposal_hash) {
  auto idx = tbl.get_index<"byhash"_n>();
  return idx.find(proposal_hash);
}

void send_callback_if_any(const D::callback_handler& cb,
                          eosio::name coopname,
                          const eosio::checksum256& proposal_hash,
                          uint8_t status,
                          const eosio::asset& amount,
                          eosio::name self) {
  if (cb.contract.value == 0) return;
  // Payload: (coopname, proposal_hash, status, total_actual, data).
  // status = ExpenseDomain::ProposalStatus — инициатор различает CLOSED vs DECLINED.
  // coopname нужен инициатору для скоупа таблиц (capital::progexpenses scope=coopname).
  eosio::action(
    eosio::permission_level{self, "active"_n},
    cb.contract,
    cb.action,
    std::make_tuple(coopname, proposal_hash, status, amount, cb.data)
  ).send();
}

bool has_secondary_funding(const D::proposal& row) {
  return row.funding.has_value() && row.funding.value().secondary_wallet.value != 0;
}

void apply_pay_leg(eosio::name self, eosio::name coopname, eosio::name wallet,
                   uint8_t mechanics, const eosio::asset& amount,
                   eosio::name recipient, const eosio::checksum256& proposal_hash) {
  if (amount.amount <= 0) return;
  const auto& ops = expense_ops_for(wallet);
  const auto code = static_cast<D::Mechanics>(mechanics) == D::Mechanics::ADVANCE
    ? ops.advance
    : ops.direct;
  if (ops.has_transit()) {
    Ledger2::apply(self, coopname, ops.to_fund, processes::expense::PROPOSAL, amount,
                   recipient, proposal_hash, "expense:payexp:tofund");
  }
  Ledger2::apply(self, coopname, code, processes::expense::PROPOSAL, amount,
                 recipient, proposal_hash, "expense:payexp");
}

void apply_refund_leg(eosio::name self, eosio::name coopname, eosio::name wallet,
                      const eosio::asset& amount, eosio::name recipient,
                      const eosio::checksum256& proposal_hash) {
  if (amount.amount <= 0) return;
  const auto& ops = expense_ops_for(wallet);
  Ledger2::apply(self, coopname, ops.refund, processes::expense::PROPOSAL, amount,
                 recipient, proposal_hash, "expense:returnexp");
  if (ops.has_transit()) {
    Ledger2::apply(self, coopname, ops.from_fund, processes::expense::PROPOSAL, amount,
                   recipient, proposal_hash, "expense:returnexp:fromfund");
  }
}

void apply_overspend_leg(eosio::name self, eosio::name coopname, eosio::name wallet,
                         const eosio::asset& amount, eosio::name recipient,
                         const eosio::checksum256& proposal_hash) {
  if (amount.amount <= 0) return;
  const auto& ops = expense_ops_for(wallet);
  if (ops.has_transit()) {
    Ledger2::apply(self, coopname, ops.to_fund, processes::expense::PROPOSAL, amount,
                   recipient, proposal_hash, "expense:overspend:tofund");
  }
  Ledger2::apply(self, coopname, ops.overspend, processes::expense::PROPOSAL, amount,
                 recipient, proposal_hash, "expense:overspend");
}

} // namespace

// ── actions ──────────────────────────────────────────────────────────────────

void expense::createexp(name coopname, name username,
                        checksum256 proposal_hash,
                        name source_wallet,
                        std::vector<D::item> items,
                        D::callback_handler callback,
                        document2 statement,
                        eosio::binary_extension<D::funding_spec> extra_funding) {
  // Прямой вызов backend'а — авторизация кооператива; inline от контракта-инициатора
  // (capital::createpgexp и т.п.) — авторизация по whitelist, как в ledger2::apply.
  if (!has_auth(coopname)) {
    check_auth_and_get_payer_or_fail(contracts_whitelist);
  }

  verify_document_or_fail(statement, {username});
  // Записку на расход подписывает тот, от чьего имени она подана: транзакцию
  // шлёт кооператив, и подпись чужим ключом иначе прошла бы как своя.
  verify_signer_keys_or_fail(statement, username);
  eosio::check(!items.empty(), "СЗ должен содержать хотя бы один item");
  ensure_unique_item_hashes(items);
  eosio::check(ledger2_is_known_wallet(source_wallet),
               "source_wallet не найден в LEDGER2_WALLET_REGISTRY");
  // Источник определяет ledger2-коды всех операций жизненного цикла —
  // отказываем сразу при создании, а не в момент оплаты.
  expense_ops_for(source_wallet);

  auto tbl = get_proposals(get_self(), coopname);
  eosio::check(find_proposal(tbl, proposal_hash) == tbl.get_index<"byhash"_n>().end(),
               "СЗ с таким proposal_hash уже существует");

  // Механика оплаты задаётся на каждом item отдельно (ADVANCE | DIRECT) —
  // в одном СЗ допустимо смешение: ledger2-проводка payexp идёт по-позиционно
  // с кодом, выведенным из механики конкретного item'а.
  for (auto& it : items) {
    eosio::check(it.planned_amount.is_valid() && it.planned_amount.amount > 0,
                 "planned_amount каждого item должен быть положительным");
    eosio::check(it.mechanics <= static_cast<uint8_t>(D::Mechanics::DIRECT),
                 "Неизвестная mechanics item (0 = ADVANCE, 1 = DIRECT)");
    eosio::check(it.recipient_type <= static_cast<uint8_t>(D::RecipientType::ORG),
                 "Неизвестный recipient_type item");

    // Инвариант: пайщик (SELF/MEMBER) получает только аванс под отчёт на личные
    // реквизиты (расходом станет после его отчёта чеком); организация — только
    // прямую оплату по выставленным реквизитам, аванс ей не выдаётся.
    if (it.recipient_type == static_cast<uint8_t>(D::RecipientType::ORG)) {
      eosio::check(it.mechanics == static_cast<uint8_t>(D::Mechanics::DIRECT),
                   "Организации/ИП доступна только оплата по счёту (DIRECT)");
    } else {
      eosio::check(it.mechanics == static_cast<uint8_t>(D::Mechanics::ADVANCE),
                   "Пайщику средства выдаются только авансом под отчёт (ADVANCE)");
      eosio::check(it.recipient != name(),
                   "recipient обязателен для получателя-пайщика");
      eosio::check(is_account(it.recipient),
                   "Аккаунт получателя-пайщика не существует");
    }

    it.status        = static_cast<uint8_t>(D::ItemStatus::APPROVED);
    it.actual_amount = zero_like(it.planned_amount);
  }

  const auto total = sum_planned(items);

  D::funding_split split{
    .secondary_wallet  = eosio::name{},
    .primary_allocated = total,
    .primary_used      = zero_like(total),
    .secondary_used    = zero_like(total),
  };
  if (extra_funding.has_value() && extra_funding.value().secondary_wallet.value != 0) {
    const auto& spec = extra_funding.value();
    eosio::check(spec.secondary_wallet != source_wallet,
                 "EXPENSES_DUPLICATE_SOURCE_WALLET: Резервный кошелёк-источник совпадает с основным");
    eosio::check(ledger2_is_known_wallet(spec.secondary_wallet),
                 "EXPENSES_UNKNOWN_SECONDARY_WALLET: secondary_wallet не найден в LEDGER2_WALLET_REGISTRY");
    expense_ops_for(spec.secondary_wallet);
    eosio::check(spec.primary_allocated.is_valid() && spec.primary_allocated.symbol == total.symbol,
                 "EXPENSES_PRIMARY_ALLOC_INVALID: Некорректный символ или сумма primary_allocated");
    eosio::check(spec.primary_allocated.amount > 0 && spec.primary_allocated.amount < total.amount,
                 "EXPENSES_PRIMARY_ALLOC_RANGE: primary_allocated при составном финансировании должна быть больше нуля и меньше суммы СЗ");
    split.secondary_wallet  = spec.secondary_wallet;
    split.primary_allocated = spec.primary_allocated;
  }

  tbl.emplace(RamPayer::of(tbl, coopname), [&](auto& row) {
    row.id              = tbl.available_primary_key();
    row.coopname        = coopname;
    row.proposal_hash   = proposal_hash;
    row.username        = username;
    row.source_wallet   = source_wallet;
    row.status          = static_cast<uint8_t>(D::ProposalStatus::CREATED);
    row.items           = items;
    row.total_planned   = total;
    row.total_actual    = zero_like(total);
    row.callback        = callback;
    row.statement_doc   = statement;
    row.decision_doc    = document2{};
    row.created_at      = eosio::current_time_point();
    row.updated_at      = row.created_at;
    row.funding.emplace(split);
  });

  // СЗ утверждает совет (как возвраты паевых взносов): ставим вопрос в повестку.
  // Утверждение председателем после голосования → callback authexp от _soviet;
  // отклонение (отрицательный консенсус / просрочка) → declexp с причиной.
  ::Soviet::create_agenda(
    _expense,
    coopname,
    username,
    get_valid_soviet_action("createexp"_n),
    proposal_hash,
    _expense,
    "authexp"_n,
    "declexp"_n,
    statement,
    std::string("")
  );
}

void expense::authexp(name coopname, checksum256 proposal_hash, document2 decision) {
  require_auth(_soviet);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::CREATED),
               "Авторизовать можно только СЗ в статусе CREATED");

  verify_document_or_fail(decision);

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    row.decision_doc = decision;
    row.status       = static_cast<uint8_t>(D::ProposalStatus::AUTHORIZED);
    row.updated_at   = eosio::current_time_point();
  });
}

void expense::declexp(name coopname, checksum256 proposal_hash, std::string reason) {
  require_auth(_soviet);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  // Отклонение возможно только пока ни один item не оплачен: после payexp деньги
  // уже ушли через ledger2, и decline разъехался бы с учётом инициатора
  // (callback DECLINED возвращает инициатору весь резерв). Частично исполненный
  // СЗ завершается обычным путём: reportexp / returnexp → closeexp.
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::CREATED) ||
               it->status == static_cast<uint8_t>(D::ProposalStatus::AUTHORIZED),
               "Отклонить можно только СЗ без оплат (статусы CREATED / AUTHORIZED)");

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    row.status     = static_cast<uint8_t>(D::ProposalStatus::DECLINED);
    row.updated_at = eosio::current_time_point();
  });

  // Callback инициатору (capital::onpgexpdone и т.п.); total_actual здесь всегда 0 —
  // оплат до decline не было (см. проверку статусов выше).
  send_callback_if_any(it->callback, coopname, proposal_hash,
                       static_cast<uint8_t>(D::ProposalStatus::DECLINED),
                       it->total_actual, get_self());
}

void expense::payexp(name coopname, checksum256 proposal_hash, checksum256 item_hash,
                     asset actual_amount) {
  require_auth(coopname);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::AUTHORIZED) ||
               it->status == static_cast<uint8_t>(D::ProposalStatus::PARTIALLY_PAID),
               "Оплата возможна только из статусов AUTHORIZED / PARTIALLY_PAID");
  eosio::check(actual_amount.is_valid() && actual_amount.amount > 0,
               "actual_amount должен быть положительным");

  bool item_found = false;
  uint8_t paid_mechanics = 0;
  name paid_recipient{};
  asset from_primary = actual_amount;
  asset from_secondary = zero_like(actual_amount);
  name sec_wallet{};

  ensure_single_item_match(it->items, item_hash);

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    bool all_reported = true;
    for (auto& i : row.items) {
      if (i.item_hash == item_hash) {
        eosio::check(i.status == static_cast<uint8_t>(D::ItemStatus::APPROVED),
                     "Item уже оплачен или закрыт");
        eosio::check(actual_amount.symbol == i.planned_amount.symbol,
                     "Символ actual_amount не совпадает с планом item");
        eosio::check(actual_amount.amount <= i.planned_amount.amount,
                     "Сумма оплаты не может превышать план item; доплата сверх плана — через overspendexp");
        i.actual_amount = actual_amount;
        // DIRECT не имеет фазы подотчёта (нет ADVANCE_HOLD): закрывающие документы
        // прикладывает сам кассир, item считается отчитанным сразу после оплаты.
        i.status = static_cast<D::Mechanics>(i.mechanics) == D::Mechanics::DIRECT
          ? static_cast<uint8_t>(D::ItemStatus::REPORTED)
          : static_cast<uint8_t>(D::ItemStatus::PAID);
        paid_mechanics = i.mechanics;
        paid_recipient = i.recipient;
        item_found = true;
      }
      if (i.status != static_cast<uint8_t>(D::ItemStatus::REPORTED)) {
        all_reported = false;
      }
    }
    eosio::check(item_found, "item с заданным hash не найден в СЗ");
    row.total_actual += actual_amount;
    if (has_secondary_funding(row)) {
      auto& f = row.funding.value();
      sec_wallet = f.secondary_wallet;
      const int64_t primary_rem = f.primary_allocated.amount > f.primary_used.amount
        ? (f.primary_allocated.amount - f.primary_used.amount) : 0;
      const int64_t take_primary = actual_amount.amount < primary_rem ? actual_amount.amount : primary_rem;
      const int64_t take_secondary = actual_amount.amount - take_primary;
      f.primary_used.amount   += take_primary;
      f.secondary_used.amount += take_secondary;
      from_primary   = asset{take_primary, actual_amount.symbol};
      from_secondary = asset{take_secondary, actual_amount.symbol};
    } else if (row.funding.has_value() && row.funding.value().primary_used.is_valid()) {
      row.funding.value().primary_used += actual_amount;
    }
    // DIRECT-only СЗ становится готов к закрытию сразу после последней оплаты.
    row.status = all_reported
      ? static_cast<uint8_t>(D::ProposalStatus::REPORT_SUBMITTED)
      : static_cast<uint8_t>(D::ProposalStatus::PARTIALLY_PAID);
    row.updated_at = eosio::current_time_point();
  });

  // ledger2-проводка по механике оплаченного item'а — выдача аванса или прямая
  // оплата; при составном финансировании сначала расходуется основной источник,
  // затем резервный в той же транзакции.
  apply_pay_leg(get_self(), coopname, it->source_wallet, paid_mechanics, from_primary, paid_recipient, proposal_hash);
  if (from_secondary.amount > 0) {
    apply_pay_leg(get_self(), coopname, sec_wallet, paid_mechanics, from_secondary, paid_recipient, proposal_hash);
  }
}

void expense::reportexp(name coopname, checksum256 proposal_hash, checksum256 item_hash) {
  require_auth(coopname);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::PARTIALLY_PAID),
               "Отчёт возможен только по СЗ в статусе PARTIALLY_PAID");

  asset item_amount = asset{0, it->total_actual.symbol};
  bool item_found = false;
  name item_recipient{};

  ensure_single_item_match(it->items, item_hash);

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    bool all_reported = true;
    for (auto& i : row.items) {
      if (i.item_hash == item_hash) {
        eosio::check(i.status == static_cast<uint8_t>(D::ItemStatus::PAID),
                     "Отчёт возможен только для оплаченных items");
        eosio::check(static_cast<D::Mechanics>(i.mechanics) == D::Mechanics::ADVANCE,
                     "reportexp применим только к ADVANCE-механике");
        i.status   = static_cast<uint8_t>(D::ItemStatus::REPORTED);
        item_amount = i.actual_amount;
        item_recipient = i.recipient;
        item_found  = true;
      }
      if (i.status != static_cast<uint8_t>(D::ItemStatus::REPORTED)) {
        all_reported = false;
      }
    }
    eosio::check(item_found, "item с заданным hash не найден в СЗ");
    if (all_reported) {
      row.status = static_cast<uint8_t>(D::ProposalStatus::REPORT_SUBMITTED);
    }
    row.updated_at = eosio::current_time_point();
  });

  // ledger2: BURN кошелька-подотчёта на остаточный actual item'а (выдано −
  // возвращено + доплачено), без бухпроводки — проводка уже сделана при выдаче.
  // Подотчёт числится на получателе аванса — его username и закрывает burn.
  // Полный возврат аванса (actual == 0) — burn не нужен, подотчёт уже пуст.
  if (item_amount.amount > 0) {
    Ledger2::apply(get_self(), coopname, expense_ops_for(it->source_wallet).report,
                   processes::expense::PROPOSAL, item_amount,
                   item_recipient, proposal_hash, "expense:reportexp");
  }
}

void expense::closeexp(name coopname, checksum256 proposal_hash) {
  require_auth(coopname);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::REPORT_SUBMITTED),
               "Закрыть можно только СЗ в статусе REPORT_SUBMITTED");

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    row.status     = static_cast<uint8_t>(D::ProposalStatus::CLOSED);
    row.updated_at = eosio::current_time_point();
  });

  // Callback на финализацию (capital::onpgexpdone и т.п.) — если был установлен при createexp.
  send_callback_if_any(it->callback, coopname, proposal_hash,
                       static_cast<uint8_t>(D::ProposalStatus::CLOSED),
                       it->total_actual, get_self());
}

void expense::returnexp(name coopname, checksum256 proposal_hash, checksum256 item_hash,
                        asset return_amount) {
  require_auth(coopname);

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::PARTIALLY_PAID),
               "Возврат возможен только по СЗ в статусе PARTIALLY_PAID");

  bool item_found = false;
  name item_recipient{};
  asset to_primary = return_amount;
  asset to_secondary = zero_like(return_amount);
  name sec_wallet{};

  ensure_single_item_match(it->items, item_hash);

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    for (auto& i : row.items) {
      if (i.item_hash == item_hash) {
        eosio::check(i.status == static_cast<uint8_t>(D::ItemStatus::PAID),
                     "Возврат возможен только из статуса PAID");
        eosio::check(static_cast<D::Mechanics>(i.mechanics) == D::Mechanics::ADVANCE,
                     "returnexp применим только к ADVANCE-механике");
        eosio::check(return_amount.is_valid() &&
                     return_amount.symbol == i.actual_amount.symbol,
                     "Символ return_amount не совпадает с item");
        eosio::check(return_amount.amount > 0 && return_amount.amount <= i.actual_amount.amount,
                     "return_amount должен быть положительным и не превышать actual_amount");
        // Settlement-запись: статус item НЕ меняется (остаётся PAID) — после
        // возврата остатка получатель штатно отчитывается reportexp по
        // фактически потраченной части (при полном возврате — actual == 0).
        i.actual_amount -= return_amount;
        item_recipient = i.recipient;
        item_found = true;
        break;
      }
    }
    eosio::check(item_found, "item с заданным hash не найден в СЗ");
    row.total_actual -= return_amount;
    if (has_secondary_funding(row)) {
      auto& f = row.funding.value();
      sec_wallet = f.secondary_wallet;
      // Возврат аванса сначала гасит резервный источник (например средства инициаторов),
      // чтобы долг перед резервным источником был минимальным.
      const int64_t ret_sec = return_amount.amount < f.secondary_used.amount
        ? return_amount.amount : f.secondary_used.amount;
      const int64_t ret_pri = return_amount.amount - ret_sec;
      eosio::check(ret_pri <= f.primary_used.amount,
                   "EXPENSES_RETURN_EXCEEDS_USED: Сумма возврата превышает оплаченное по источникам");
      f.secondary_used.amount -= ret_sec;
      f.primary_used.amount   -= ret_pri;
      to_secondary = asset{ret_sec, return_amount.symbol};
      to_primary   = asset{ret_pri, return_amount.symbol};
    } else if (row.funding.has_value() && row.funding.value().primary_used.is_valid()) {
      row.funding.value().primary_used -= return_amount;
    }
    row.updated_at   = eosio::current_time_point();
  });

  if (to_secondary.amount > 0) {
    apply_refund_leg(get_self(), coopname, sec_wallet, to_secondary, item_recipient, proposal_hash);
  }
  if (to_primary.amount > 0) {
    apply_refund_leg(get_self(), coopname, it->source_wallet, to_primary, item_recipient, proposal_hash);
  }
}

void expense::overspendexp(name coopname, checksum256 proposal_hash, checksum256 item_hash,
                           asset overspend_amount) {
  require_auth(coopname);
  eosio::check(overspend_amount.is_valid() && overspend_amount.amount > 0,
               "EXPENSES_OVERSPEND_AMOUNT_INVALID: overspend_amount должен быть положительным");

  auto tbl = get_proposals(get_self(), coopname);
  auto idx = tbl.get_index<"byhash"_n>();
  auto it  = idx.find(proposal_hash);
  eosio::check(it != idx.end(), "EXPENSES_PROPOSAL_NOT_FOUND: СЗ не найден");
  eosio::check(it->status == static_cast<uint8_t>(D::ProposalStatus::PARTIALLY_PAID),
               "EXPENSES_OVERSPEND_WRONG_STATUS: Перерасход возможен только по СЗ в статусе PARTIALLY_PAID");
  eosio::check(overspend_amount.symbol == it->total_planned.symbol,
               "EXPENSES_OVERSPEND_SYMBOL_MISMATCH: Символ перерасхода не совпадает с валютой плана");

  bool item_found = false;
  name item_recipient{};
  asset required_after = zero_like(it->total_planned);
  asset spend_primary = overspend_amount;
  asset spend_secondary = zero_like(overspend_amount);
  name sec_wallet{};

  // Маршрут добора перерасхода — по сохранённому коллбэку инициатора, а не
  // только по кошельку-источнику: прямую СЗ без коллбэка нельзя ошибочно
  // отправить в программу, у которой нет записи об этом расходе.
  const bool is_capital_expense = it->callback.contract == _capital;
  const bool is_branch_expense = it->callback.contract == _branch;
  const bool is_edubridge_expense = it->callback.contract == _edubridge;

  ensure_single_item_match(it->items, item_hash);

  idx.modify(it, RamPayer::of(idx, coopname), [&](auto& row) {
    const asset old_total_actual = row.total_actual;
    for (auto& i : row.items) {
      if (i.item_hash == item_hash) {
        eosio::check(i.status == static_cast<uint8_t>(D::ItemStatus::PAID),
                     "EXPENSES_OVERSPEND_ITEM_NOT_PAID: Перерасход регистрируется только из статуса PAID");
        eosio::check(static_cast<D::Mechanics>(i.mechanics) == D::Mechanics::ADVANCE,
                     "EXPENSES_OVERSPEND_ONLY_ADVANCE: overspendexp применим только к ADVANCE-механике");
        eosio::check(overspend_amount.symbol == i.actual_amount.symbol,
                     "EXPENSES_OVERSPEND_SYMBOL_MISMATCH: Символ overspend_amount не совпадает с item");
        // Settlement-запись: статус item НЕ меняется (остаётся PAID) — подотчёт
        // (теперь на полную сумму выдано + доплата) закрывается штатным reportexp,
        // который сделает burn ADVANCE_HOLD на итоговый actual.
        i.actual_amount += overspend_amount;
        item_recipient = i.recipient;
        item_found = true;
        break;
      }
    }
    eosio::check(item_found, "EXPENSES_ITEM_NOT_FOUND: item с заданным hash не найден в СЗ");
    __int128 required_after_amount = 0;
    for (const auto& j : row.items) {
      required_after_amount += (j.status == static_cast<uint8_t>(D::ItemStatus::APPROVED))
        ? static_cast<__int128>(j.planned_amount.amount)
        : static_cast<__int128>(j.actual_amount.amount);
    }
    // Единый потолок перерасхода (C28-120): итоговая сумма по расходу с учётом
    // неоплаченных позиций плана не превышает двукратный изначально заявленный план
    // (2 × total_planned), чтобы последующий payexp не смог пробить потолок.
    const __int128 max_total = static_cast<__int128>(row.total_planned.amount) * 2;
    eosio::check(required_after_amount <= max_total,
                 "EXPENSES_OVERSPEND_LIMIT_EXCEEDED: Итоговая сумма расхода не может превышать двукратный утверждённый план");
    required_after = asset{static_cast<int64_t>(required_after_amount), row.total_planned.symbol};
    row.total_actual += overspend_amount;

    // Для расхода КУ с основным источником w.brn.expns добор перерасхода в
    // branch::onexpovr берёт сначала свободный остаток общего кошелька участка,
    // а недостающее добирает из w.mkt.ipool — зеркалим это разбиение здесь до
    // inline-вызовов ledger2.
    if (is_branch_expense && row.source_wallet == ledger2_wallets::BRANCH_EXPENSE_POOL) {
      branch_expenses_index be_tbl(_branch, coopname.value);
      auto be_idx = be_tbl.get_index<"byhash"_n>();
      auto be_it = be_idx.find(proposal_hash);
      if (be_it != be_idx.end() && required_after.amount > be_it->amount.amount) {
        const int64_t deficit = required_after.amount - be_it->amount.amount;
        const int64_t common_avail = Ledger2::get_user_available(coopname, ledger2_wallets::BRANCH_COMMON, be_it->braname).amount;
        const int64_t add_primary = common_avail > 0 ? (deficit < common_avail ? deficit : common_avail) : 0;
        const int64_t add_secondary = deficit - add_primary;
        if (!has_secondary_funding(row) && add_secondary > 0) {
          const asset old_common = be_it->common_part(ledger2_wallets::MARKETPLACE_INVEST_POOL);
          row.funding.emplace(D::funding_split{
            .secondary_wallet  = ledger2_wallets::MARKETPLACE_INVEST_POOL,
            .primary_allocated = asset{old_common.amount + add_primary, overspend_amount.symbol},
            .primary_used      = old_total_actual,
            .secondary_used    = zero_like(overspend_amount),
          });
        } else if (row.funding.has_value() && row.funding.value().primary_allocated.is_valid()) {
          row.funding.value().primary_allocated.amount += add_primary;
        }
      }
    }

    if (has_secondary_funding(row)) {
      auto& f = row.funding.value();
      sec_wallet = f.secondary_wallet;
      const int64_t primary_rem = f.primary_allocated.amount > f.primary_used.amount
        ? (f.primary_allocated.amount - f.primary_used.amount) : 0;
      const int64_t take_primary = overspend_amount.amount < primary_rem ? overspend_amount.amount : primary_rem;
      const int64_t take_secondary = overspend_amount.amount - take_primary;
      f.primary_used.amount   += take_primary;
      f.secondary_used.amount += take_secondary;
      spend_primary   = asset{take_primary, overspend_amount.symbol};
      spend_secondary = asset{take_secondary, overspend_amount.symbol};
    } else if (row.funding.has_value() && row.funding.value().primary_used.is_valid()) {
      row.funding.value().primary_used += overspend_amount;
    }

    row.updated_at   = eosio::current_time_point();
  });

  // Добор недостающих средств в пул-источник до списания доплаты в ledger2 (C28-120):
  // inline-вызов инициатору исполняется полностью (включая его пополнение пула)
  // до следующего inline-вызова текущей транзакции.
  if (is_capital_expense) {
    eosio::action(
      eosio::permission_level{get_self(), "active"_n},
      _capital,
      Names::Capital::ON_PROGRAM_EXPENSE_OVERRUN,
      std::make_tuple(coopname, proposal_hash, required_after)
    ).send();
  } else if (is_branch_expense) {
    eosio::action(
      eosio::permission_level{get_self(), "active"_n},
      _branch,
      Names::Branch::ON_BRANCH_EXPENSE_OVERRUN,
      std::make_tuple(coopname, proposal_hash, required_after)
    ).send();
  } else if (is_edubridge_expense) {
    eosio::action(
      eosio::permission_level{get_self(), "active"_n},
      _edubridge,
      Names::Edubridge::ON_EDU_EXPENSE_OVERRUN,
      std::make_tuple(coopname, proposal_hash, required_after)
    ).send();
  }

  // ledger2: доплата перерасхода — TRANSFER пул-источник → подотчёт получателя
  // (зеркало выдачи аванса на сумму доплаты). Закрытие на полную сумму — в reportexp.
  apply_overspend_leg(get_self(), coopname, it->source_wallet, spend_primary, item_recipient, proposal_hash);
  if (spend_secondary.amount > 0) {
    apply_overspend_leg(get_self(), coopname, sec_wallet, spend_secondary, item_recipient, proposal_hash);
  }
}

/**
 * @brief Очистка отработавших записей (lib/core/cleanup.hpp).
 *
 * Правил нет: закрытые и отклонённые предложения расхода остаются. Удаление строки заново запускает обработчики контроллера и переписывает дату оплаты — сначала правка контроллера.
 *
 * @note Авторизация требуется от аккаунта контракта.
 */
void expense::cleanup() {
  require_auth(get_self());
  Cleanup::budget budget;
  Cleanup::report(get_self(), budget);
}
