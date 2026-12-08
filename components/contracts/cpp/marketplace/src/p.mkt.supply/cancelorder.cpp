/**
 * @brief Заказчик отменяет заказ / отказывается от получения позиции
 *        (Story 4.4 + удержание при отказе, p.mkt.supply).
 *
 * Граница удержания — акцепт поставщиком (acceptorder). До акцепта поставщик
 * ещё не взял обязательство и ничего не везёт — отмена бесплатна (полный
 * возврат резерва и обеспечительной части). После акцепта поставщик уже принял
 * заявку и доставляет имущество, кооператив несёт риск его оплаты — отказ
 * пайщика удерживает 50% тела заказа и обеспечительной части на кошелёк к
 * списанию (членским взносом участка они станут первого числа месяца —
 * задача 99D-18); имущество остаётся на складе КУ, вторая половина
 * возвращается пайщику.
 *
 * Отказ после приёмки (acceptcoop) не отменяет долг поставщику: имущество
 * оприходовано (Дт 10 / Кт 76) и выплата по нему идёт своим чередом. Пока она
 * не завершена, заказ стирать нельзя — обратные вызовы шлюза `payconfirm` /
 * `paydecline` и повторная инициация ищут его по хэшу, а отказ обратного
 * вызова откатил бы подтверждение кассира. Поэтому такой заказ переходит в
 * статус `refused` и живёт до подтверждения выплаты, которое стирает его само
 * (задача 99D-14). Если выплата уже завершена — стирается сразу.
 *
 * Guards:
 *  - Order существует, actor == order.orderer.
 *  - active                                   → бесплатно (полный возврат).
 *  - accepted / supplyprep / acceptcoop       → удержание 50% (после акцепта).
 *  - readyrecv                                → удержание 50%: отказ от
 *    имущества, которое ждёт на участке выдачи (п. 4.4.5 Положения ЦПП,
 *    задача 99D-39). Оформляет пайщик сам или оператор участка, когда истёк
 *    срок хранения: срок проверяет приложение, контракт — статус и удержание.
 *  - issuepend / issueauth / issueact1        → закрыто: выдача начата
 *    заявлением, сначала её отменяет оператор (cancelissue).
 *  - received / refused                       → закрыто (имущество выдано
 *    либо отказ уже состоялся).
 *  - Заказ из остатка кооператива (offerer == coopname, см. stockorder):
 *    поставщика и его риска нет — отмена бесплатна в acceptcoop и readyrecv,
 *    пока выдача не начата заявлением (requirement 76, решение 11).
 *
 * @ingroup public_marketplace_actions
 */
void marketplace::cancelorder(eosio::name coopname,
                               eosio::name orderer,
                               checksum256 order_hash) {
  require_auth(coopname);

  auto o = Marketplace::get_order_by_hash_or_fail(coopname, order_hash);
  eosio::check(o.orderer == orderer, "Вы не заказчик этого заказа");
  const bool is_stock_order = (o.offerer == coopname);

  if (is_stock_order) {
    // Остаток кооператива: нет поставщика — отмена бесплатна до выдачи.
    eosio::check(o.status == OrderStatus::ACCEPTED_TO_COOP ||
                 o.status == OrderStatus::READY_TO_RECEIVE,
                 "Нельзя отменить заказ из остатка: выдача уже начата");
    Marketplace::refund_order_full(coopname, o);
  } else if (o.status == OrderStatus::ACTIVE) {
    // До акцепта поставщиком — бесплатно.
    Marketplace::refund_order_full(coopname, o);
  } else if (o.status == OrderStatus::ACCEPTED ||
             o.status == OrderStatus::SUPPLY_PREPARED ||
             o.status == OrderStatus::ACCEPTED_TO_COOP ||
             o.status == OrderStatus::READY_TO_RECEIVE) {
    // После акцепта поставщиком — удержание 50%, в том числе когда имущество
    // уже ждёт на участке выдачи.
    Marketplace::retain_refusal_penalty(coopname, o);

    if ((o.status == OrderStatus::ACCEPTED_TO_COOP ||
         o.status == OrderStatus::READY_TO_RECEIVE) &&
        Marketplace::is_supplier_settlement_open(o)) {
      // Имущество принято, долг поставщику ещё не погашен: заказ остаётся
      // до подтверждения выплаты, payconfirm сотрёт его после проводки.
      Marketplace::update_order(coopname, o.id, [&](auto& upd) {
        upd.status = OrderStatus::REFUSED;
      });
      return;
    }
  } else {
    eosio::check(false, o.status == OrderStatus::REFUSED
                          ? "MARKETPLACE_REFUSAL_DONE: Отказ по заказу уже зафиксирован: ожидается расчёт с поставщиком"
                          : o.status == OrderStatus::RECEIVED
                          ? "MARKETPLACE_ORDER_RECEIVED: Имущество по заказу уже выдано"
                          : "MARKETPLACE_ISSUE_STARTED: Выдача по заказу начата — сначала оператор участка отменяет выдачу");
  }

  // Отмена / отказ — терминал жизненного цикла заказа: запись стирается из RAM,
  // история остаётся в журнале действий.
  Marketplace::erase_order(coopname, o.id);
}
