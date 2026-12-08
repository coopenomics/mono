/**
 * @brief Пайщик у стойки участка выдачи отказывается от части заказа, а
 *        оператор участка фиксирует отказ до начала выдачи (п. 4.4.5
 *        Положения ЦПП «Стол заказов», задача 99D-39).
 *
 * Заказ уменьшается на отказанное количество; остальное выдаётся обычным
 * путём (issuestmt → … → issueact2). По отказанной части — те же правила, что
 * при отказе от заказа целиком (`cancelorder`): после акцепта поставщиком
 * удерживается 50 % стоимости и обеспечительной части этой части, вторая
 * половина возвращается на свободный паевой «Стола заказов»; заказ из остатка
 * кооператива (поставщика и его риска нет) — без удержания. Отказанное
 * имущество остаётся на складе участка. Долг поставщику считается от принятой
 * стоимости (`accepted_cost`) и от отказа не меняется.
 *
 * Стоимость отказанной части — разность стоимости заказа и стоимости остатка
 * (`calc_cost`), чтобы остаток считался тем же правилом, что и при создании
 * заказа. Обеспечительная часть остатка — пропорционально стоимости
 * (`pro_rata`, как в issueact2), отказанной части — разность.
 *
 * Guards:
 *  - actor coopname (require_auth);
 *  - order.status == readyrecv (имущество на участке, выдача не начата);
 *  - signer уполномочен на участке выдачи;
 *  - количество в единице заказа, больше нуля, меньше заказанного и кратно
 *    упаковке (отказ от всего количества — `cancelorder`).
 *
 * @ingroup public_marketplace_actions
 */
void marketplace::refusepart(eosio::name coopname,
                             eosio::name signer,
                             checksum256 order_hash,
                             eosio::asset quantity) {
  require_auth(coopname);

  auto o = Marketplace::get_order_by_hash_or_fail(coopname, order_hash);
  eosio::check(o.status == OrderStatus::READY_TO_RECEIVE,
               "MARKETPLACE_REFUSE_PART_STATUS: Отказ от части заказа оформляется, когда имущество ждёт на участке выдачи и выдача не начата");

  auto branch = get_branch_or_fail(coopname, o.delivery_braname);
  eosio::check(branch.is_user_authorized(signer),
               "MARKETPLACE_REFUSE_PART_SIGNER: Подписант не уполномочен оформлять отказ на данном кооперативном участке");

  eosio::check(quantity.is_valid() && quantity.symbol == o.quantity.symbol,
               "MARKETPLACE_REFUSE_PART_UNIT: Единица количества не совпадает с единицей заказа");
  eosio::check(quantity.amount > 0,
               "MARKETPLACE_REFUSE_PART_QUANTITY: Количество отказа должно быть больше нуля");
  eosio::check(quantity < o.quantity,
               "MARKETPLACE_REFUSE_PART_WHOLE: Отказ от всего количества оформляется отказом от заказа целиком");
  Marketplace::check_packaging(quantity, o.package_size);

  const eosio::asset remain_quantity = o.quantity - quantity;
  const eosio::asset remain_cost =
      Marketplace::calc_cost(remain_quantity, o.unit_price, o.package_size);
  const eosio::asset part_cost = o.total_cost - remain_cost;
  eosio::check(part_cost.amount > 0,
               "MARKETPLACE_REFUSE_PART_COST: Стоимость отказанной части должна быть больше нуля");

  const eosio::asset locked_fee = Marketplace::get_order_membership_fee(o);
  const eosio::asset remain_fee = locked_fee.amount > 0
      ? Marketplace::pro_rata(locked_fee, remain_cost.amount, o.total_cost.amount)
      : eosio::asset(0, _root_govern_symbol);
  const eosio::asset part_fee = locked_fee - remain_fee;

  if (o.offerer == coopname) {
    // Остаток кооператива: поставщика нет — отказ от части без удержания.
    Ledger2::apply(_marketplace, coopname,
                   operations::marketplace::UNLOCK_ORDER,
                   processes::marketplace::SUPPLY,
                   part_cost, o.orderer, o.hash,
                   Marketplace::Memo::get_part_refusal_memo(o.id));
    Marketplace::refund_secure_part(coopname, o, part_fee);
  } else {
    Marketplace::retain_refusal_penalty_of(coopname, o, part_cost, part_fee,
                                           Marketplace::Memo::get_part_refusal_memo(o.id));
  }

  Marketplace::update_order(coopname, o.id, [&](auto& upd) {
    upd.quantity        = remain_quantity;
    upd.actual_quantity = remain_quantity;
    upd.total_cost      = remain_cost;
    upd.fact_cost       = remain_cost;
    upd.membership_fee  = remain_fee;
  });
}
