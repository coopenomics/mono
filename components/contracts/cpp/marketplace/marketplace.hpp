#pragma once

#include <eosio/asset.hpp>
#include <eosio/contract.hpp>
#include <eosio/crypto.hpp>
#include <eosio/eosio.hpp>
#include <eosio/multi_index.hpp>
#include <eosio/system.hpp>
#include <eosio/time.hpp>

#include <string>
#include <vector>

#include "../lib/index.hpp"
#include "../lib/core/marketplace/marketplace.hpp"
#include "../lib/core/marketplace/memo.hpp"
#include "../lib/core/branch/branch.hpp"
#include "../lib/core/ledger2/ledger2.hpp"

using namespace eosio;
using namespace Marketplace;

/**
 * \ingroup public_contracts
 *
 * @brief Контракт `marketplace` — кооперативный «Стол заказов» в паевой
 * модели (компонент 68, решение владельца 06.09.2026): пайщик вносит паевой
 * взнос под заказ, кооператив закупает имущество, пайщик получает его как
 * возврат паевого взноса по заявлению, протоколу совета и акту.
 *
 * Реализует canonical actions трёх процессов из YAML-стандартов:
 *  - **p.mkt.supply**: createorder, stockorder, cancelorder, expireorder,
 *    acceptorder, declineorder, signsupp, signchair, addpayout, sendpayout,
 *    payconfirm, paydecline, closepayout, releasepay, readyissue, refusepart, issuestmt, onmktisauth, onmktisdecl, issueact1,
 *    issueact2, cancelissue, closeorder, markdown, setfee.
 *  - **p.mkt.return**: submretrn, aprretrem, rejretrem, accretrn, onmktrtauth,
 *    onmktrtdecl, handback, rejretrn.
 *  - **p.mkt.claim** (1 action): admitclaim — гарантийная претензия
 *    поставщику, выставляемая контрактом в onmktrtauth; по умолчанию поставщик
 *    не согласен и ничего не делает, признание переводит сумму в долг.
 *  - **p.mkt.wroff** (4 actions): propwroff, execwroff, onmktwoauth, onmktwodecl.
 *    Cписание скоропорта идёт через канонический паттерн «решение совета»:
 *    backend подписывает Заявление о списании (registry 1106) ключом
 *    кооператива, вызывает `propwroff` (запись wroffprops::proposed) +
 *    `soviet::createagenda(type=mktwroff, callback=onmktwoauth/onmktwodecl)`.
 *    После голосования совета и подписи Протокола (registry 1105) chairman'ом
 *    soviet::exec автоматически вызывает callback `onmktwoauth` (PROPOSED →
 *    AUTHORIZED, сохраняется protocol2) или `onmktwodecl` (PROPOSED → REJECTED).
 *    Только после AUTHORIZED backend циклом по items вызывает `execwroff`
 *    per-item (o.mkt.wroff на каждой позиции).
 *
 * Все per-batch операции на on-chain выполняются per-Order (бэкенд
 * проходит циклом по Order'ам соответствующего batch'а, объединяя их по
 * `batch_hash`). Векторов order_hashes в actions нет — это ограничение
 * на размер транзакции в Antelope (тысячи orders в одной транзакции
 * не пройдут).
 *
 * Все ledger2-движения средств — через `Ledger2::apply(_marketplace, …)`,
 * никаких прямых wallet/account-операций. 13 marketplace-операций
 * зарегистрированы в `lib/core/ledger2/operations.hpp` (`OPERATION_REGISTRY`).
 *
 * Composite-операции (consum+consum2, return+return2, wroff+wroff2) —
 * последовательные `Ledger2::apply` в одной транзакции Antelope (атомарность
 * через single-action wrapper).
 *
 * Авторизация подписей под актами / решениями привязана к кооперативному
 * участку (КУ) через контракт `branch` и helper
 * `Branch::is_user_authorized(coopname, braname, signer)` — председатель
 * КУ может делегировать подпись доверенному лицу из `coobranch.trusted[]`.
 *
 * Источник правды по логике actions, гардам, state-переходам и
 * операциям — три YAML-файла рядом с этим .hpp:
 *  - `p.mkt.supply.standard.yaml`
 *  - `p.mkt.return.standard.yaml`
 *  - `p.mkt.wroff.standard.yaml`
 *
 * Donor-actions старой клиринговой модели (FR19a, AR30) удалены вместе с
 * соответствующими таблицами `Marketplace::request/segment/shipment`.
 */
class [[eosio::contract(MARKETPLACE)]] marketplace : public coop_contract {

public:
  marketplace(eosio::name receiver, eosio::name code,
              eosio::datastream<const char *> ds)
      : coop_contract(receiver, code, ds) {}

  // ── p.mkt.supply ─────────────────────────────────────────────────────

  /**
   * @brief Заказчик размещает заказ на товар из каталога (Story 4.1).
   * Паевая модель (задача 99D-18): обеспечительная часть паевого взноса — со
   * свободного паевого w.mkt.share (o.mkt.fee), тело — с его остатка
   * (o.mkt.lockp). Заявления здесь нет: недостающее пайщик заранее
   * транслировал действием `convert` по заявлению 1110; свободного паевого
   * обязано хватать на обеспечительную часть и тело целиком. С главного
   * паевого без заявления заказ не берёт ничего.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void createorder(eosio::name coopname,
                                      eosio::name orderer,
                                      checksum256 order_hash,
                                      checksum256 offer_hash,
                                      eosio::name offerer,
                                      eosio::name delivery_braname,
                                      eosio::asset quantity,
                                      eosio::asset unit_price,
                                      eosio::asset package_size,
                                      uint32_t warranty_period_secs,
                                      checksum256 batch_hash);

  /**
   * @brief Трансляция паевого взноса из ЦПП «Цифровой кошелёк» в ЦПП «Стол
   * заказов» по Заявлению 1110 — первым действием транзакции оформления.
   * Заявление пишется на недостающее на свободном паевом «Стола заказов»:
   * часть тела и обеспечительной части паевого взноса; o.mkt.conv
   * (w.wal.share → w.mkt.share, без проводки — оба на 80; задача 99D-18).
   * Сумма приходит разбитой по заказам (`targets`), и на
   * каждый заказ эмитится своя операция с `process_hash = order_hash` —
   * перевод идёт первым шагом нитки того заказа, который оплачивает. Пустой
   * `targets` (или нулевые суммы) — действие только публикует заявление.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void convert(eosio::name coopname,
                                 eosio::name orderer,
                                 std::vector<convert_target> targets,
                                 document2 convert_statement);

  /**
   * @brief Заказ из обезличенного остатка склада кооператива (requirement 76).
   * Продавец — сам кооператив (`offerer == coopname`), имущество уже на
   * счёте 10 после ранее закрытых приёмок, поэтому Order создаётся сразу в
   * `acceptcoop` и идёт только через выдачу (readyissue → issuestmt → … →
   * issueact2). Этапы поставки и выплата поставщику для такого заказа не
   * существуют.
   *
   * Заказ из остатка фондируется как обычный заказ: обеспечительная часть со
   * свободного паевого «Стола заказов» (o.mkt.fee), тело с его остатка
   * (o.mkt.lockp); недостающее транслируется заранее по заявлению 1110.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void stockorder(eosio::name coopname,
                                     eosio::name orderer,
                                     checksum256 order_hash,
                                     checksum256 offer_hash,
                                     eosio::name delivery_braname,
                                     eosio::asset quantity,
                                     eosio::asset unit_price,
                                     eosio::asset package_size,
                                     uint32_t warranty_period_secs,
                                     checksum256 batch_hash);

  /**
   * @brief Заказчик отменяет заказ до акцепта (Story 4.4). Триггерит o.mkt.unlock.
   * Заказ из остатка кооператива (offerer == coopname) отменяется и в
   * `acceptcoop` / `readyrecv` — пока выдача не начата заявлением.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void cancelorder(eosio::name coopname,
                                      eosio::name orderer,
                                      checksum256 order_hash);

  /**
   * @brief Backend закрывает Order по сроку: не набранный к концу цикла
   * отсечки (active) либо принятый поставщиком и не привезённый за 48 часов
   * от акцепта (accepted). Полный возврат резерва и обеспечительной части без
   * удержания, запись стирается. Сроки считает бэкенд; для каждого заказа
   * вызывается отдельный `expireorder`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void expireorder(eosio::name coopname,
                                      checksum256 order_hash);

  /**
   * @brief Закрыть выданный заказ после выхода гарантийного срока:
   * терминал жизненного цикла, запись стирается из RAM. Вызывается
   * автоматизированной службой по расписанию; до выхода гарантийного
   * срока, при незавершённой выплате поставщику или открытом возврате
   * закрытие отклоняется.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void closeorder(eosio::name coopname,
                                     checksum256 order_hash);

  /**
   * @brief Поставщик акцептует один Order (Story 4.5).
   * Без ledger2-операций — статус active → accepted. Backend проходит циклом
   * по orders соответствующего batch'а, вызывая `acceptorder` per Order.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void acceptorder(eosio::name coopname,
                                      eosio::name offerer,
                                      checksum256 order_hash);

  /**
   * @brief Поставщик отказывается от одного Order'а до акцепта (Story 4.5).
   * Per-Order: o.mkt.unlock на total_cost + статус active → cancelled.
   * Backend проходит циклом по orders батча, вызывая `declineorder` per Order.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void declineorder(eosio::name coopname,
                                       eosio::name offerer,
                                       checksum256 order_hash);

  /**
   * @brief Поставщик первой подписью на АПП приёмки фиксирует партию по одному
   * Order'у (Story 5.3/5.4). Без ledger2-операций — статус accepted →
   * supply_prepared. Параметр `accept_braname` указывает приёмный КУ; запись
   * в Order. Подпись валидируется как `verify_document_or_fail(act, {offerer})`.
   * Backend проходит циклом по orders батча с одинаковым `act`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void signsupp(eosio::name coopname,
                                   eosio::name offerer,
                                   checksum256 order_hash,
                                   eosio::name accept_braname,
                                   document2 act);

  /**
   * @brief Председатель приёмного КУ ставит закрывающую подпись на АПП
   * приёмки одного Order'а (Story 5.3/5.4). Per-Order: только o.mkt.purch
   * (Дт 10 / Кт 86). Выплата поставщику (o.mkt.payout) — отдельным lazy
   * action'ом `payout` после подтверждения кассиром фактического банковского
   * перевода (E11 техдолг 598-16, Locked Decision L12). Авторизация подписи:
   * председатель / trustee / trusted ∈ branches[o.accept_braname]. Backend
   * проходит циклом по orders батча с одинаковым `act`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void signchair(eosio::name coopname,
                                    eosio::name signer,
                                    checksum256 order_hash,
                                    eosio::asset actual_quantity,
                                    eosio::asset actual_unit_price,
                                    document2 act);

  /**
   * @brief Заказ включается в пакет выплаты поставщику (решение владельца
   * 19.11.2026). Узел в конце дня собирает принятые и ещё не оплаченные
   * заказы поставщика в один пакет: по одному действию на заказ. Контракт
   * прибавляет к пакету принятую стоимость за вычетом удержанного
   * гарантийного долга (o.mkt.deduct + o.mkt.offset). Первое действие с новым
   * хэшем заводит пакет. Заказ: payout_status none/declined → pending.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void addpayout(eosio::name coopname,
                                    checksum256 payout_hash,
                                    checksum256 order_hash);

  /**
   * @brief Пакет выплаты отправляется кассиру: inline `gateway::createoutpay`
   * на сумму пакета, `outcome_hash` — хэш пакета. Пакет open → sent, сумма
   * больше не меняется.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void sendpayout(eosio::name coopname,
                                     checksum256 payout_hash);

  /**
   * @brief Обратный вызов gateway::outcomplete — кассир подтвердил перевод
   * пакета. Пакет sent → paid; проводки ставит `closepayout` по каждому
   * заказу. Авторизация: `_gateway`. `outcome_hash` — хэш пакета.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void payconfirm(eosio::name coopname,
                                     checksum256 outcome_hash);

  /**
   * @brief Обратный вызов gateway::outdecline — кассир отметил, что перевод
   * пакета не состоялся. Пакет sent → declined, причина сохраняется; заказы
   * возвращает `releasepay`. Авторизация: `_gateway`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void paydecline(eosio::name coopname,
                                     checksum256 outcome_hash,
                                     std::string reason);

  /**
   * @brief Заказ оплаченного пакета закрывается: o.mkt.payout (Дт 76 / Кт 51)
   * на принятую стоимость за вычетом удержания; заказ pending → completed
   * (после отказа пайщика — стирается). Последний заказ стирает пакет.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void closepayout(eosio::name coopname,
                                      checksum256 order_hash);

  /**
   * @brief Заказ отклонённого пакета возвращается в ожидание выплаты:
   * pending → declined, причина отказа переносится в заказ. Последний заказ
   * стирает пакет.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void releasepay(eosio::name coopname,
                                     checksum256 order_hash);

  // ── p.mkt.claim ── гарантийная претензия поставщику (задача 99D-13) ───────

  /**
   * @brief Поставщик признал гарантийную претензию: `pending → admitted`,
   * o.mkt.admit (TRANSFER w.mkt.claim → w.mkt.debt, Дт 76 / Кт 91). Признанная
   * сумма гасится удержанием из следующих выплат поставщику (`payout`).
   * Несогласие действия в цепи не имеет: сумма остаётся на кошельке
   * непризнанных претензий как основание для иска.
   * Авторизация: кооператив; `supplier` обязан совпасть с поставщиком претензии.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void admitclaim(eosio::name coopname,
                                     eosio::name supplier,
                                     checksum256 claim_hash);

  /**
   * @brief Списание уценки по заказу из остатка кооператива (requirement 76).
   * Разница между стоимостью прибытия выданного и фактической суммой выдачи
   * выбывает со счёта 10 в прочие расходы: o.mkt.loss (NONE, Дт 91 / Кт 10).
   * Вместе с o.mkt.consum даёт выбытие по полной стоимости прибытия — на
   * складе ничего не зависает. Вызывает backend после финализации выдачи
   * (сумму считает по выданным позициям). Погашение накопленного на 91
   * (Дт 86 / Кт 91) — будущий процесс по образцу списания скоропорта.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void markdown(eosio::name coopname,
                                   checksum256 order_hash,
                                   eosio::asset amount);

  /**
   * @brief Установка единой ставки обеспечительной части паевого взноса
   * «Стола заказов». Одна ставка на весь кооператив (HUNDR_PERCENTS = 100%);
   * задаёт администратор. Применяется к новым заказам; в созданных заказах
   * сумма зафиксирована полем Order.membership_fee.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void setfee(eosio::name coopname,
                                 uint64_t membership_fee_percent);

  // ── Коэффициент экономического участия (задачи 99D-21, 99D-33; процесс p.mkt.due) ──
  /**
   * @brief Доля инициатора участка в остатке экономии месяца после возврата
   * пайщикам и фондов накопления (HUNDR_PERCENTS = 100%); остальное — фонду
   * социального обеспечения по участку. По умолчанию 61,8 %. Ставит администратор.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void setshares(eosio::name coopname,
                                    uint64_t initiator_share_percent);
  /**
   * @brief Доля пайщиков в экономии месяца (HUNDR_PERCENTS = 100%): возвращается
   * пайщикам первой, остальное делится дальше. По умолчанию 38,2 %. Отдельная
   * настройка от доли инициатора. Ставит администратор.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void setretshare(eosio::name coopname,
                                      uint64_t return_share_percent);
  /**
   * @brief Расчёт итога периода участка: стоимость заказов и собранная
   * обеспечительная часть — из счётчика участка в цепи; узел передаёт только
   * факты о расходах, которых в цепи нет: оплачено по плану, служебные
   * записки, материальная помощь из денег участка и цель плановых расходов.
   * Контракт считает цель резерва, расходы, членский взнос участка, фонды,
   * долю инициатора, возврат и ставки (задача 99D-34).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void closeperiod(eosio::name coopname,
                                      eosio::name braname,
                                      uint32_t period,
                                      eosio::asset planned,
                                      eosio::asset memos,
                                      eosio::asset aid_paid,
                                      eosio::binary_extension<eosio::asset> planned_target);
  /**
   * @brief Стереть строку прогона участка (позапрошлый месяц); зовёт ИСТОК.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void delperiod(eosio::name coopname,
                                    eosio::name braname,
                                    uint32_t period);
  /**
   * @brief Списание строки счётчика пайщика за период по ставкам итога:
   * участку, в фонды накопления, инициатору, остаток — пайщику на свободный
   * паевой; удержания при отказе — участку целиком. Суммы — из счётчика в
   * цепи, узел называет пайщика, участок и период. Строка стирается.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void chargeperiod(eosio::name coopname,
                                       eosio::name username,
                                       eosio::name braname,
                                       uint32_t period);
  /**
   * @brief Выход пайщика состоялся (зовёт registrator): остаток обеспечительной
   * части к списанию — в членский взнос участка пайщика немедленно, строки его
   * счётчиков стираются.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void exitdue(eosio::name coopname,
                                  eosio::name username,
                                  checksum256 exit_hash);
  /**
   * @brief Переходное: перенос незакрытой строки зеркала узла в счётчики
   * списания при первом старте после обновления; под потолком остатка кошелька.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void migratedue(eosio::name coopname,
                                     eosio::name username,
                                     eosio::name braname,
                                     uint32_t period,
                                     eosio::asset turnover,
                                     eosio::asset due,
                                     eosio::asset retained);

  // ── Инвестиционный этап кооперативного участка (задача 99D-27) ──
  /**
   * @brief Договор участия в хозяйственной деятельности по ЦПП «Стол заказов»
   * (registry 1118): один на пайщика в кооперативе.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void signinvagr(eosio::name coopname, eosio::name username, eosio::name braname, document2 agreement);
  /**
   * @brief Вложение деньгами в участок: трансляция паевого взноса в договор
   * участия по заявлению 1119.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void investmoney(eosio::name coopname, eosio::name username, eosio::name braname,
                                      checksum256 invest_hash, eosio::asset amount, document2 statement);
  /**
   * @brief Заявление о паевом взносе имуществом в участок (registry 1120).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void createiprop(eosio::name coopname, eosio::name username, eosio::name braname,
                                      checksum256 property_hash, eosio::asset amount,
                                      std::string description, document2 statement);
  /**
   * @brief Одобрение заявления председателем участка и вопрос на повестку совета.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void approveiprop(eosio::name coopname, eosio::name braname,
                                       checksum256 property_hash, document2 approved_statement,
                                       std::string meta);
  /**
   * @brief Отказ председателя участка до передачи в совет.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void declineiprop(eosio::name coopname, eosio::name braname,
                                       checksum256 property_hash, std::string reason);
  /**
   * @brief Решение совета о приёме имущества принято (только контракт совета).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onipropauth(eosio::name coopname, checksum256 hash, document2 authorization);
  /**
   * @brief Совет отказал в приёме имущества (только контракт совета).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onipropdecl(eosio::name coopname, checksum256 hash, std::string reason);
  /**
   * @brief Акт приёма-передачи имущества: подпись вносящего (registry 1122).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void act1iprop(eosio::name coopname, eosio::name username,
                                    checksum256 property_hash, document2 act);
  /**
   * @brief Председатель совета подписал акт приёма имущества второй подписью
   * в «Запросах одобрения» — имущество принято (только контракт совета).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void apprvipact(eosio::name coopname, eosio::name username,
                                     checksum256 property_hash, document2 approved_document);
  /**
   * @brief Отказ председателя совета в подписи акта приёма имущества не
   * допускается (только контракт совета): действие всегда отклоняет отказ.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void dclipact(eosio::name coopname, eosio::name username,
                                   checksum256 property_hash, std::string reason);
  /**
   * @brief Выделение средств инициаторов под расход участка (только branch).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void fundipool(eosio::name coopname, eosio::name braname, eosio::asset amount,
                                    checksum256 hash);
  /**
   * @brief Возврат невыделенного остатка средств инициаторов (только branch).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void unfundipool(eosio::name coopname, eosio::name braname, eosio::asset amount,
                                      checksum256 hash);
  /**
   * @brief Расход из пула оплачен: деньги инициаторов входят в базу возврата (только branch).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void spentipool(eosio::name coopname, eosio::name braname, eosio::asset amount,
                                     checksum256 hash);
  /**
   * @brief Трансляция возвращённого вложения в главный паевой по заявлению 1123;
   * сумму считает контракт.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void claiminv(eosio::name coopname, eosio::name username, eosio::name braname,
                                   checksum256 claim_hash, document2 statement);
  /**
   * @brief Выход инициатора одобрен: снять его с базы возврата участков (только registrator).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void exitinv(eosio::name coopname, eosio::name username);

  // ── p.mkt.supply: выдача по заявлению, протоколу совета и акту (паевая модель) ──
  /**
   * @brief Оператор участка выдачи отмечает поступление имущества по заказу на
   * свой участок: `acceptcoop → readyrecv`, `current_warehouse_braname` =
   * участок выдачи. Подписи и документов нет — заказчику уходит уведомление,
   * что заказ можно забирать. Заменяет прежнюю первую подпись акта (readyissue).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void readyissue(eosio::name coopname,
                                     eosio::name signer,
                                     checksum256 order_hash);
  /**
   * @brief Оператор участка выдачи фиксирует отказ пайщика от части заказа до
   * начала выдачи (п. 4.4.5 Положения ЦПП, задача 99D-39): заказ уменьшается на
   * отказанное количество, по отказанной части после акцепта поставщиком
   * удерживается 50 % стоимости и обеспечительной части, заказ из остатка
   * кооператива — без удержания. Статус остаётся `readyrecv`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void refusepart(eosio::name coopname,
                                     eosio::name signer,
                                     checksum256 order_hash,
                                     eosio::asset quantity);
  /**
   * @brief Заказчик на пункте выдачи подписывает Заявление о возврате паевого
   * взноса имуществом (1113) на фактический состав после сверки:
   * `readyrecv → issuepend`. Факт (количество, цена) фиксируется в заказе;
   * тем же действием контракт инлайн ставит повестку совета
   * (`soviet::createagenda`, тип `mktissue`, hash = order_hash, обратные
   * вызовы onmktisauth / onmktisdecl). Движений по средствам нет; при факте
   * больше заказа заранее проверяется, что свободного паевого «Стола
   * заказов» хватает на обеспечительную часть и тело доплаты.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void issuestmt(eosio::name coopname,
                                    eosio::name orderer,
                                    checksum256 order_hash,
                                    eosio::asset actual_quantity,
                                    eosio::asset actual_unit_price,
                                    document2 statement,
                                    std::string meta);
  /**
   * @brief Обратный вызов совета: решение о возврате паевого взноса имуществом
   * принято — `issuepend → issueauth`, Протокол (1114) сохраняется в заказе.
   * Единственно допустимая авторизация — `_soviet`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktisauth(eosio::name coopname,
                                      checksum256 hash,
                                      document2 authorization);
  /**
   * @brief Обратный вызов совета: отказ по заявлению либо просрочка повестки —
   * `issuepend → readyrecv`, документы выдачи снимаются, факт возвращается к
   * заказу. Движений по средствам нет.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktisdecl(eosio::name coopname,
                                      checksum256 hash,
                                      std::string reason);
  /**
   * @brief Первая подпись Акта приёма-передачи (1115) заказчиком во исполнение
   * протокола совета: `issueauth → issueact1`. Без движений по средствам.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void issueact1(eosio::name coopname,
                                    eosio::name orderer,
                                    checksum256 order_hash,
                                    document2 act);
  /**
   * @brief Закрывающая подпись Акта приёма-передачи председателем (доверенным,
   * оператором) участка выдачи: `issueact1 → received`. Только здесь идут
   * движения: корректировка по факту (o.mkt.unlock при факте меньше,
   * o.mkt.lockp при факте больше), возврат паевого взноса имуществом
   * o.mkt.consum (Дт 80 / Кт 10) на фактическую сумму, пересчёт обеспечительной
   * части (o.mkt.refund / o.mkt.fee со свободного паевого) и переход её факта
   * на кошелёк к списанию (o.mkt.todue). Открывается гарантийное окно; акт публикуется в реестре
   * документов пакетом процесса заказа.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void issueact2(eosio::name coopname,
                                    eosio::name delivery_signer,
                                    checksum256 order_hash,
                                    document2 act);
  /**
   * @brief Оператор участка отменяет начатую выдачу: из `issueauth` /
   * `issueact1` обратно в `readyrecv`; документы выдачи снимаются, резерв не
   * трогается. Из `issuepend` отмена невозможна — повестка совета открыта.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void cancelissue(eosio::name coopname,
                                      eosio::name signer,
                                      checksum256 order_hash);

  // ── p.mkt.return ─────────────────────────────────────────────────────

  /**
   * @brief Пайщик подаёт заявление на гарантийный возврат (Story 7.1).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void submretrn(eosio::name coopname,
                                    eosio::name orderer,
                                    checksum256 request_hash,
                                    checksum256 original_order_hash,
                                    eosio::asset actual_quantity,
                                    std::string reason_text,
                                    std::vector<checksum256> photos,
                                    document2 statement);

  /**
   * @brief Председатель удалённо одобряет очный визит (Story 7.2). Авторизация:
   * подписант ∈ branches[braname]; параметр `braname` фиксирует КУ, в котором
   * рассматривается заявление.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void aprretrem(eosio::name coopname,
                                    eosio::name signer,
                                    eosio::name braname,
                                    checksum256 request_hash);

  /**
   * @brief Председатель удалённо отказывает (Story 7.2). Авторизация:
   * подписант ∈ branches[braname].
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void rejretrem(eosio::name coopname,
                                    eosio::name signer,
                                    eosio::name braname,
                                    checksum256 request_hash,
                                    std::string reason);

  /**
   * @brief Оператор участка принимает имущество у стойки (паевая модель):
   * `approvvisit → retpend`. Оператор подписывает Заявление в совет об отмене
   * сделки (1116; `statement` — только его подпись) и тем же действием
   * контракт ставит повестку совета (`soviet::createagenda`, тип `mktretrn`,
   * hash = request_hash, обратные вызовы onmktrtauth / onmktrtdecl).
   * Движений по средствам нет — баланс заказчика восстанавливается только по
   * решению совета.
   * Авторизация: подписант ∈ branches[braname].
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void accretrn(eosio::name coopname,
                                   eosio::name signer,
                                   eosio::name braname,
                                   checksum256 request_hash,
                                   document2 statement,
                                   std::string meta,
                                   document2 reclamation);

  /**
   * @brief Председатель отказывает на очном осмотре (Story 7.3).
   * Авторизация: подписант ∈ branches[braname].
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void rejretrn(eosio::name coopname,
                                   eosio::name signer,
                                   eosio::name braname,
                                   checksum256 request_hash,
                                   std::string reason);

  /**
   * @brief Обратный вызов совета: сделка отменена, имущество на складе —
   * `retpend → ∅`. Одной транзакцией: o.mkt.return (ISSUE w.mkt.share,
   * Дт 10 / Кт 80) и возврат обеспечительной части за возвращённое с кошелька
   * к списанию на свободный паевой (o.mkt.undue; задача 99D-18). Запись заявки
   * стирается; протокол (1117) уходит в пакет документов заказа через
   * контракт soviet. Единственно допустимая авторизация — `_soviet`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktrtauth(eosio::name coopname,
                                      checksum256 hash,
                                      document2 authorization);
  /**
   * @brief Обратный вызов совета: отказ в отмене сделки — `retpend →
   * retdecl`. Имущество остаётся на участке и ждёт заказчика; движений нет.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktrtdecl(eosio::name coopname,
                                      checksum256 hash,
                                      std::string reason);
  /**
   * @brief Оператор участка выдал имущество заказчику обратно после отказа
   * совета (`retdecl`); пока повестка открыта, выдача обратно недоступна.
   * Документа нет — имущество участок юридически
   * не принимал. Запись заявки стирается, заказ остаётся выданным с прежним
   * гарантийным окном. Авторизация: подписант ∈ branches[braname].
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void handback(eosio::name coopname,
                                   eosio::name signer,
                                   eosio::name braname,
                                   checksum256 request_hash);


  // ── p.mkt.wroff ──────────────────────────────────────────────────────

  /**
   * @brief Backend выносит проект списания на повестку совета (Story 8.1).
   * Без ledger2-операций — только создание proposal с N позициями (статус
   * proposed) и тем же inline-вызовом ставит повестку: `soviet::createagenda`
   * от `permission_level{_marketplace, active}` с `callback_contract=marketplace`,
   * `confirm_callback=onmktwoauth`, `decline_callback=onmktwodecl`,
   * `type=mktwroff`, `hash=proposal_hash`, `statement` (Заявление 1106).
   * Проект может подаваться председателем (за подписью) либо автоматически —
   * мост повестки целиком на контракте, без участия backend.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void propwroff(eosio::name coopname,
                                    eosio::name proposed_by,
                                    checksum256 proposal_hash,
                                    std::vector<wroff_item> items,
                                    document2 statement,
                                    std::string meta);

  /**
   * @brief Callback от `soviet::exec` после авторизации Протокола совета
   * (registry 1105) председателем (Story 8.4). PROPOSED → AUTHORIZED;
   * сохраняется `authorization` в `wroffprops.protocol`. Цикл per-item
   * списания запускает backend через `execwroff` после получения этой дельты.
   *
   * Авторизация: контракт `_soviet` (`require_auth(_soviet)`); сигнатура
   * соответствует `authorize_action_effect` в soviet — `(coopname, hash,
   * authorization)`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktwoauth(eosio::name coopname,
                                      checksum256 hash,
                                      document2 authorization);

  /**
   * @brief Callback от `soviet::cancelexprd` (или от любого decline-эффекта в
   * soviet) — повестка отклонена или просрочена (Story 8.4). PROPOSED →
   * REJECTED; `reason` сохраняется в `wroffprops.reject_reason`. Без
   * ledger2-движений.
   *
   * Сигнатура `(coopname, hash, reason)` соответствует
   * `DECLINE_CALLBACK_SIGNATURE` в `lib/core/soviet/soviet.hpp:19`.
   * Авторизация: `_soviet`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void onmktwodecl(eosio::name coopname,
                                      checksum256 hash,
                                      std::string reason);

  /**
   * @brief Backend исполняет одну позицию авторизованного проекта списания
   * (Story 8.4). Per-item: `o.mkt.wroff`, `items[item_index].executed = true`.
   * Когда все items исполнены, статус AUTHORIZED → EXECUTED.
   *
   * Защита от газового лимита (тысячи позиций в одной транзакции Antelope
   * не помещаются) — backend проходит цикл и вызывает `execwroff` per item.
   *
   * Guards:
   *  - proposal.status == AUTHORIZED (callback `onmktwoauth` уже отработал);
   *  - подписант (`signer`) авторизован для КУ-источника
   *    (`branches[items[item_index].braname]`).
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void execwroff(eosio::name coopname,
                                    eosio::name signer,
                                    checksum256 proposal_hash,
                                    uint64_t item_index);

  /**
   * @brief Председатель кооперативного участка подтверждает фактическое
   * списание со склада своего КУ по авторизованному советом проекту
   * (ручной шаг стола ПВЗ).
   *
   * Совет лишь принимает решение о допустимости списания (proposed →
   * authorized); фактическое выбытие имущества со склада инициирует
   * председатель КУ, подписывая Служебную записку о списании (registry
   * 1111). Один вызов закрывает все неисполненные позиции одного КУ
   * (`braname`) за одну транзакцию: per-КУ гранулярность разбивает большой
   * проект так, чтобы протокол поместился в лимит транзакции, и привязывает
   * выбытие к подписи ответственного за склад.
   *
   * Эффект:
   *  - Ledger2::apply(o.mkt.wroff) по каждой неисполненной позиции с этим
   *    `braname` (Дт 91 / Кт 10), как в `execwroff`.
   *  - Служебная записка `memo` публикуется в реестр документов актом пакета
   *    списания (`soviet::newact`, package = proposal_hash) — при Заявлении о
   *    списании и Протоколе совета.
   *  - Позиции КУ помечаются executed; когда исполнены все позиции проекта,
   *    запись proposal стирается из RAM (терминал жизненного цикла).
   *
   * Guards:
   *  - proposal.status == AUTHORIZED (совет уже одобрил);
   *  - `signer` уполномочен для КУ `braname`
   *    (`branches[braname].is_user_authorized`) — председатель КУ или его
   *    доверенное лицо;
   *  - у проекта есть хотя бы одна неисполненная позиция этого КУ.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void confirmwroff(eosio::name coopname,
                                       eosio::name signer,
                                       checksum256 proposal_hash,
                                       eosio::name braname,
                                       document2 memo);

  // ── service ──────────────────────────────────────────────────────────

  /**
   * @brief Перенос открытых обязательств перед поставщиками на кошелёк к
   * оплате `w.mkt.topay` (задача 99D-16). По каждому поставщику считает
   * непогашенное по принятым заказам без завершённой выплаты (принятая
   * стоимость минус удержанное при инициации) и начисляет только разницу с
   * текущим остатком кошелька (o.mig.topay) — повторный запуск ничего не
   * удваивает. Обходит все кооперативы; вызывается при установке контракта,
   * как `migrate` остальных контрактов. Авторизация: `_marketplace`.
   * @ingroup public_marketplace_actions
   */
  [[eosio::action]] void migrate();
  /// Очистка отработавших записей по правилам контракта (lib/core/cleanup.hpp); плейбук вызывает её на каждом деплое.
  [[eosio::action]] void cleanup();
};
