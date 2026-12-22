/**
 * @brief Callback от gateway о фактическом подтверждении выплаты
 * материальной помощи (requirement b6 «Экономика КУ», процесс p.brn.aid).
 *
 * Inline-action отправляется контрактом gateway из `gateway::outcomplete`
 * после того, как кассир подтвердил реальный банковский перевод получателю.
 * Здесь — единственное место, где применяется списание. С 2026-08-13
 * кооператив удерживает НДФЛ, поэтому сумма заявления расходится надвое:
 *
 *  - Ledger2::apply(o.brn.aidtax, tax, …, hash=aid.hash) — TRANSFER
 *    w.brn.aidreq → w.sov.ndfl, Дт 86 / Кт 68 (удержанный налог);
 *  - Ledger2::apply(o.brn.aidfnd, net, …, hash=aid.hash) — TRANSFER
 *    w.brn.aidreq → w.fnd.mutual, без проводки (транзит через фонд взаимного
 *    обеспечения, задача 99D-25);
 *  - Ledger2::apply(o.brn.aid, net, …, hash=aid.hash) — BURN с кошелька
 *    фонда w.fnd.mutual, Дт 86 / Кт 51 (выплата на руки).
 *
 * Ровно ту же сумму `net` кассир увидел в исходящем платеже: она посчитана
 * из `aid.amount` тем же `BranchNdfl`, поэтому расхождения между платёжкой и
 * проводкой быть не может.
 *
 * Выплата подтверждена — терминал жизненного цикла: запись заявления стирается
 * из RAM, история — в журнале действий и в решении совета.
 *
 * Guards:
 *  - require_auth(_gateway) — callback легитимен только от gateway-контракта;
 *  - заявление найдено по outcome_hash и одобрено советом (статус authorized):
 *    исходящий платёж создаётся только в `onaidauth`, поэтому иной статус
 *    означал бы выплату в обход решения совета.
 *
 * @ingroup public_branch_actions
 */
[[eosio::action]] void branch::aidconfirm(eosio::name coopname,
                                           eosio::checksum256 outcome_hash) {
  require_auth(_gateway);

  branch_aids_index aids(_branch, coopname.value);
  auto byhash = aids.get_index<"byhash"_n>();
  auto it = byhash.find(outcome_hash);
  eosio::check(it != byhash.end(),
               "Заявление на материальную помощь не найдено по outcome_hash из callback'а gateway");
  eosio::check(it->status == AidStatus::AUTHORIZED,
               "Выплата материальной помощи не одобрена решением совета");

  // Кооператив — налоговый агент: с персонального кошелька уходит вся сумма
  // заявления, но двумя разными путями. Порядок важен — сначала удержание,
  // потом выплата: если на кошельке не хватает средств (получатель успел
  // перевести их в «Стол заказов»), транзакция упадёт до того, как деньги
  // уйдут получателю, а не после.
  const eosio::asset tax = BranchNdfl::calc_tax(it->amount);
  const eosio::asset invest_part = it->invest_part(ledger2_wallets::MARKETPLACE_INVEST_POOL);
  const eosio::asset own_part    = it->own_part(ledger2_wallets::MARKETPLACE_INVEST_POOL);

  // При составной выплате (задача 99D-46) налог и сумма на руки распределяются
  // между персональной частью (счёт 86) и частью инициаторов (счёт 26) без
  // остатка округления: tax_own + tax_inv == tax, net_own + net_inv == net,
  // tax_own + net_own == own_part, tax_inv + net_inv == invest_part.
  // Налог на счёте 68 ведётся в целых рублях (шаг 10 000 единиц актива),
  // поэтому сумму tax_own округляем к ближайшему целому рублю внутри допустимого
  // интервала [min_own, max_own] (а при узком интервале — к целой копейке 100),
  // чтобы проводки Дт 86 / Кт 68 и Дт 26 / Кт 68 не содержали дробных копеек.
  int64_t tax_own_units = 0;
  if (invest_part.amount == 0) {
    tax_own_units = tax.amount;
  } else if (own_part.amount == 0) {
    tax_own_units = 0;
  } else {
    const int64_t min_own = tax.amount > invest_part.amount ? (tax.amount - invest_part.amount) : 0;
    const int64_t max_own = tax.amount < own_part.amount ? tax.amount : own_part.amount;
    const int64_t raw_own = static_cast<int64_t>(
      (static_cast<__int128>(tax.amount) * static_cast<__int128>(own_part.amount)) /
      static_cast<__int128>(it->amount.amount));
    auto snap_to_step = [&](int64_t step, int64_t& out) -> bool {
      const int64_t lo = ((min_own + step - 1) / step) * step;
      const int64_t hi = (max_own / step) * step;
      if (lo > hi) return false;
      int64_t rounded = ((raw_own + step / 2) / step) * step;
      if (rounded < lo) rounded = lo;
      if (rounded > hi) rounded = hi;
      out = rounded;
      return true;
    };
    constexpr int64_t STEP_RUB = 10'000;
    constexpr int64_t STEP_KOP = 100;
    if (!snap_to_step(STEP_RUB, tax_own_units) && !snap_to_step(STEP_KOP, tax_own_units)) {
      tax_own_units = raw_own;
      if (tax_own_units < min_own) tax_own_units = min_own;
      if (tax_own_units > max_own) tax_own_units = max_own;
    }
  }
  const int64_t tax_inv_units = tax.amount - tax_own_units;
  const eosio::asset tax_own(tax_own_units, it->amount.symbol);
  const eosio::asset net_own(own_part.amount - tax_own_units, it->amount.symbol);
  const eosio::asset tax_inv(tax_inv_units, it->amount.symbol);
  const eosio::asset net_inv(invest_part.amount - tax_inv_units, it->amount.symbol);

  if (own_part.amount > 0) {
    // Заявление, поданное до кошелька заявлений (08.11.2026), переводит сумму
    // с персонального кошелька в момент выплаты; дальше путь общий.
    if (!it->source.has_value()) {
      Ledger2::apply(_branch, coopname, operations::branch::AID_REQUEST, processes::branch::AID,
                     own_part, it->username, it->hash,
                     "Сумма заявления на материальную помощь переведена на кошелёк заявлений");
    }
    if (tax_own.amount > 0) {
      Ledger2::apply(_branch, coopname,
                     operations::branch::FINANCIAL_AID_TAX,
                     processes::branch::AID,
                     tax_own, it->username, it->hash,
                     "Удержание налога на доходы физических лиц из материальной помощи");
    }
    if (net_own.amount > 0) {
      // Транзит через фонд социально-экономического взаимодействия и социального обеспечения
      // (задача 99D-25, решение владельца 03.11.2026): сумма на руки сначала
      // направляется на кошелёк фонда, затем списывается с фонда (Дт 86 / Кт 51).
      Ledger2::apply(_branch, coopname,
                     operations::branch::AID_TO_FUND,
                     processes::branch::AID,
                     net_own, it->username, it->hash,
                     "Направление материальной помощи в фонд социально-экономического взаимодействия и социального обеспечения");
      Ledger2::apply(_branch, coopname,
                     operations::branch::FINANCIAL_AID,
                     processes::branch::AID,
                     net_own, it->username, it->hash,
                     "Материальная помощь доверенному кооперативного участка");
    }
  }

  if (invest_part.amount > 0) {
    // Выплата из средств инициаторов участка (задача 99D-28): налог и сумма на
    // руки списываются с пула по счёту 26 «Общехозяйственные расходы», транзита
    // через фонд нет — средства не фондовые; часть инициаторов входит в базу
    // возврата их паевых взносов.
    if (tax_inv.amount > 0) {
      Ledger2::apply(_branch, coopname,
                     operations::marketplace::INVEST_AID_TAX,
                     processes::branch::AID,
                     tax_inv, it->username, it->hash,
                     "Удержание налога на доходы физических лиц из материальной помощи, получатель " +
                       it->username.to_string());
    }
    if (net_inv.amount > 0) {
      Ledger2::apply(_branch, coopname,
                     operations::marketplace::INVEST_AID,
                     processes::branch::AID,
                     net_inv, it->username, it->hash,
                     "Материальная помощь из средств инициаторов участка, получатель " + it->username.to_string());
    }
    MarketInvest::spent_pool(_branch, coopname, it->braname, invest_part, it->hash);
  }

  byhash.erase(it);
}
