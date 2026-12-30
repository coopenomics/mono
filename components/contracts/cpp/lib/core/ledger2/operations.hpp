#pragma once

#include <array>
#include <cstdint>
#include <string_view>

#include <eosio/eosio.hpp>

#include "accounts.hpp"
#include "processes.hpp"
#include "wallets.hpp"

/**
 * @brief Реестр именованных операций ledger2 (operation registry).
 *
 * Нейминг-рефакторинг 2026-04-24:
 *   - Раньше файл назывался `actions.hpp`, массив — `ACTION_REGISTRY`,
 *     namespace — `ledger2_ops`. Термин «action» конфликтовал с
 *     `[[eosio::action]]`, смысл operation (walletop + опц. Dr/Cr) был смазан.
 *     Теперь — «операция» (operation): атомарная единица учёта ledger2.
 *   - eosio::name-строки получили префикс `o.` (operation), чтобы
 *     отличаться от process_type (`p.`) и не коллидировать по смыслу.
 *   - C++-константы разложены по вложенным namespace по контрактам-источникам
 *     (`operations::registrator::`, `operations::capital::` и т.д.) — контракт
 *     считывается по месту вызова.
 *
 * Пересмотр 2026-05-05 (ADR-003, ADR-009):
 *   - План счетов: 04, 08, 51, 58, 80, 86.
 *   - Коммит РИД разделён на `o.cap.commit` (Dr 08/Cr 80) и `o.cap.accept`
 *     (Dr 04/Cr 08, TRANSFER GENERATOR_FUND → BLAGOROST_FUND).
 *   - `WalletOp::WALLET_ONLY` удалён (ADR-003): «без бухпроводок» определяется
 *     парой `(debit_account_id == 0, credit_account_id == 0)` на уровне записи.
 *     Для `o.cap.invest` теперь TRANSFER без проводок (оба account_id == 0).
 *   - `WalletOp::BURN` (ADR-003): `available -= amount` на `wallet_from`,
 *     без `wallet_to`. Используется в `o.wal.wthcpl` (сжигание резерва возврата
 *     с `w.wal.wpend`), `o.cap.drppre` и как зеркало ISSUE в `revert`.
 *   - Единые программные кошельки: `BLAGOROST_FUND` (`w.cap.blago`) и
 *     `GENERATOR_FUND` (`w.cap.gen`) — заменили ранее декомпозированные
 *     `bginv/bgprop/bgrid/bgmem` и `gncom/gnmem` (ADR-009).
 *   - Миграционные операции — namespace `operations::migration`.
 *
 * Реестр — строго хардкод. Новая операция требует релиза контракта.
 * На один `code` приходится ровно одна запись в `OPERATION_REGISTRY` и
 * атомарно одно движение кошелька + (для Dr/Cr-операций) одна пара проводок.
 *
 * Именование eosio::name:
 *   - `o.<contract>.<verb>`, до 12 символов (13-й символ eosio::name имеет
 *     ограничения по алфавиту — избегаем заранее).
 *   - Префиксы контрактов: `reg`, `wal` (сокр. wallet), `cap`, `mkt`, `sov`, `brn` (branch), `mig`.
 *
 * @ingroup public_ledger2_consts
 */
namespace operations {

  // registrator
  namespace registrator {
    inline constexpr eosio::name PAY_ENTRANCE  = "o.reg.payent"_n;  ///< Оплата вступительного взноса (Dr 51 / Cr 86, ISSUE ENTRANCE_FEES). Одношаговый путь adduser (без совета).
    inline constexpr eosio::name PUT_MINSHARE  = "o.reg.putmin"_n;  ///< Внесение минимального паевого при регистрации (Dr 51 / Cr 80, ISSUE MIN_SHARE_FUND). Одношаговый путь adduser (без совета).
    // Двухфазный путь через совет (reguser → confirmpay → confirmreg/declinereg):
    inline constexpr eosio::name RECEIVE_PAYMENT = "o.reg.inpay"_n;  ///< Приём регистрационного взноса кассой в ожидание решения совета (Dr 51 / Cr 76, ISSUE REGISTRATION_PENDING).
    inline constexpr eosio::name SETTLE_MINSHARE = "o.reg.setmin"_n; ///< Зачисление минимального паевого по решению совета (Dr 76 / Cr 80, TRANSFER REGISTRATION_PENDING → MIN_SHARE_FUND).
    inline constexpr eosio::name SETTLE_ENTRANCE = "o.reg.setent"_n; ///< Зачисление вступительного по решению совета (Dr 76 / Cr 86, TRANSFER REGISTRATION_PENDING → ENTRANCE_FEES).
    inline constexpr eosio::name REFUND          = "o.reg.refund"_n; ///< Возврат регистрационного взноса при отказе совета (Dr 76 / Cr 51, BURN REGISTRATION_PENDING — деньги уходят из системы банковским переводом кандидату).
    inline constexpr eosio::name MOVE_MINSHARE   = "o.reg.mvmin"_n;  ///< Перенос минимального паевого на главный паевой при выходе из кооператива (TRANSFER MIN_SHARE_FUND → SHARE_FUND_PAY, без Dr/Cr — оба кошелька на счёте 80). Готовит полный паевой к возврату.
  }

  // wallet
  namespace wallet {
    inline constexpr eosio::name COMPLETE_DEPOSIT  = "o.wal.depcpl"_n;  ///< Завершение внесения паевого взноса (Dr 51 / Cr 80, ISSUE SHARE_FUND_PAY).
    inline constexpr eosio::name COMPLETE_WITHDRAW = "o.wal.wthcpl"_n;  ///< Завершение возврата паевого взноса (Dr 80 / Cr 51, BURN с WITHDRAW_PENDING — деньги уходят из системы, без wallet_to).
    inline constexpr eosio::name REQUEST_WITHDRAW  = "o.wal.wthreq"_n;  ///< Запрос на возврат паевого: TRANSFER SHARE_FUND_PAY → WITHDRAW_PENDING (резерв, без Dr/Cr).
    inline constexpr eosio::name DECLINE_WITHDRAW  = "o.wal.wthdec"_n;  ///< Отклонение запроса на возврат: TRANSFER WITHDRAW_PENDING → SHARE_FUND_PAY (снятие резерва, без Dr/Cr).
    inline constexpr eosio::name CONVERT_TO_MEMBER = "o.wal.conv"_n;    ///< Конвертация цифрового рубля в универсальный членский кошелёк (Dr 80 / Cr 86, TRANSFER SHARE_FUND_PAY → CK_MEMBER). Conditional-шаг серии createorder в «Столе заказов».
  }

  // capital
  namespace capital {
    inline constexpr eosio::name IMPORT              = "o.cap.import"_n;   ///< Оффлайн-импорт пайщика Благорост (Dr 04 / Cr 80, ISSUE BLAGOROST_FUND). Только РИД-имущество — деньги через INVEST.
    inline constexpr eosio::name INVEST              = "o.cap.invest"_n;   ///< Инвестиция в ЦПП Благорост (TRANSFER SHARE_FUND_PAY → BLAGOROST_FUND, без Dr/Cr).
    inline constexpr eosio::name COMMIT_RID          = "o.cap.commit"_n;   ///< Коммит РИД на ответственное хранение (Dr 08 / Cr 76, ISSUE GENERATOR_FUND). Одобренный мастером коммит — переданный кооперативу объект, паевым взносом он становится по заявлению пайщика и решению совета, поэтому источник актива — обязательство перед пайщиком-владельцем коммита на 76.
    inline constexpr eosio::name ACCEPT_RID          = "o.cap.accept"_n;   ///< Приём РИД в НМА (Dr 04 / Cr 08, NONE — только бухпроводка, кошелёк остаётся на GENERATOR_FUND до конвертации сегмента).
    inline constexpr eosio::name SETTLE_RID          = "o.cap.ridshr"_n;   ///< Признание паевого взноса пайщика по принятому РИД (Dr 76 / Cr 80, NONE — кошелёк переносит convertsegm). Вторая нога акта-2: обязательство перед пайщиком гасится паевым фондом.
    inline constexpr eosio::name ACCEPT_PROPERTY     = "o.cap.actprp"_n;   ///< Акт-2 имущественный паевой взнос (Dr 04 / Cr 80, ISSUE BLAGOROST_FUND).
    inline constexpr eosio::name PREIMP              = "o.cap.preimp"_n;   ///< Первичный учёт РИД-взноса до перехода на электронный учёт (Dr 04 / Cr 80, ISSUE PREIMP_FUND).
    inline constexpr eosio::name DROP_PREIMP         = "o.cap.drppre"_n;   ///< Закрытие пред-импорт-учёта при переходе на электронный учёт (Dr 80 / Cr 04, BURN PREIMP_FUND). Вызывается из capital::importcontr перед o.cap.import.
    inline constexpr eosio::name LEND                = "o.cap.lend"_n;     ///< Выдача беспроцентного займа пайщику (Dr 58 / Cr 51, ISSUE LOAN_ISSUED).
    inline constexpr eosio::name REPAY               = "o.cap.repay"_n;    ///< Возврат займа пайщика по акту-2 (Dr 80 / Cr 58, TRANSFER LOAN_ISSUED → SHARE_FUND_PAY).
    inline constexpr eosio::name WITHDRAW_FROM_CAPITAL = "o.cap.wthcap"_n; ///< Возврат паевого из ЦПП «Благорост» в кошелёк пайщика (TRANSFER BLAGOROST_FUND → SHARE_FUND_PAY, без Dr/Cr).
    inline constexpr eosio::name CONVERT_TO_SHARE    = "o.cap.cnvshr"_n;   ///< Конвертация сегмента: РИД → главный кошелёк (TRANSFER GENERATOR_FUND → SHARE_FUND_PAY, без Dr/Cr — бухпроводка уже была сделана в ACCEPT_RID).
    inline constexpr eosio::name CONVERT_TO_BLAGO    = "o.cap.cnvbl"_n;    ///< Конвертация сегмента: РИД → ЦПП «Благорост» (TRANSFER GENERATOR_FUND → BLAGOROST_FUND, без Dr/Cr — бухпроводка уже была сделана в ACCEPT_RID).
    inline constexpr eosio::name PROGRAM_EXPENSE_TOPUP = "o.cap.pgtop"_n; ///< Пополнение пула программных расходов из инвестиций программы (ISSUE PROGRAM_EXPENSE_POOL, без Dr/Cr — деньги уже на 51, выделяется кооперативный резерв под расходы; паевые L3-кошельки пайщиков не трогаются).
    inline constexpr eosio::name PROGRAM_EXPENSE_RETURN = "o.cap.pgret"_n; ///< Возврат неизрасходованных средств пула программных расходов в инвест-пул программы (BURN PROGRAM_EXPENSE_POOL, без Dr/Cr — инверсия o.cap.pgtop при закрытии с остатком или отклонении СЗ).
  }

  // marketplace — паевая модель «Стола заказов» (компонент 68, решение 06.09.2026).
  // Тело заказа от резерва до выдачи остаётся паевым взносом на счёте 80.
  // Сверх тела пайщик вносит обеспечительную часть паевого взноса — тоже на
  // 80 (задача 99D-18, решение владельца 31.10.2026). Членским взносом она
  // становится только при списании по условиям ЦПП (o.mkt.charge + o.brn.common,
  // Дт 80 / Кт 86) — первого числа месяца после окончания гарантийного срока.
  namespace marketplace {
    inline constexpr eosio::name TRANSLATE_SHARE        = "o.mkt.conv"_n;     ///< Трансляция паевого взноса из ЦПП «Цифровой кошелёк» в ЦПП «Стол заказов» по заявлению 1110 отдельным действием convert до заказа (TRANSFER w.wal.share → w.mkt.share, без Dr/Cr — оба на 80; задача 99D-18). Сумма — недостающая в программе часть тела заказа и обеспечительной части.
    inline constexpr eosio::name LOCK_ORDER             = "o.mkt.lock"_n;     ///< ИСТОРИЧЕСКАЯ: паевой резерв под Order прямо с главного паевого (TRANSFER w.wal.share → w.mkt.order, без Dr/Cr). С задачи 99D-18 (решение владельца 31.10.2026) контракт её не проводит: с главного паевого средства приходят только трансляцией по заявлению 1110 (o.mkt.conv), резерв — только со свободного паевого (o.mkt.lockp). Строка реестра оставлена для журнала прежних заказов.
    inline constexpr eosio::name LOCK_FROM_SHARE        = "o.mkt.lockp"_n;    ///< Паевой резерв из свободного паевого «Стола заказов» (TRANSFER w.mkt.share → w.mkt.order, без Dr/Cr — оба на 80). Тело любого заказа и доплата по факту берутся отсюда в первую очередь (сюда возвращаются паевые средства при отменах, недовыдачах и гарантийных возвратах), остаток — LOCK_ORDER с w.wal.share.
    inline constexpr eosio::name UNLOCK_ORDER           = "o.mkt.unlock"_n;   ///< Возврат резерва при отмене Order'а или недовыдаче (TRANSFER w.mkt.order → w.mkt.share, без Dr/Cr — оба на 80). Средства остаются паевыми и остаются в программе: идут на тело следующих заказов (LOCK_FROM_SHARE); в общий паевой не выводятся, RECALL_SHARE — только при выходе из кооператива.
    inline constexpr eosio::name PURCHASE_FROM_SUPPLIER = "o.mkt.purch"_n;    ///< Приёмка имущества кооперативом по АПП приёмки (Dr 10 / Cr 76, ISSUE ∅ → w.mkt.topay по поставщику; имущество — аналитика по 10). Обязательство перед поставщиком на счёте расчётов с разными дебиторами и кредиторами (решение владельца 08.09.2026: 76 вместо 60) и сумма к оплате на кошельке поставщика (задача 99D-16).
    inline constexpr eosio::name PAY_SUPPLIER           = "o.mkt.payout"_n;   ///< Оплата поставщику с расчётного счёта по подтверждению кассира (Dr 76 / Cr 51, BURN с w.mkt.topay). Гасит обязательство, открытое PURCHASE_FROM_SUPPLIER.
    inline constexpr eosio::name OFFSET_PAYABLE         = "o.mkt.offset"_n;   ///< Зачёт удержанного гарантийного долга против суммы к оплате поставщику (BURN с w.mkt.topay, без проводки). Парная к DEDUCT_DEBT на ту же сумму в той же транзакции `payout`: долг поставщика и обязательство перед ним уменьшаются вместе (задача 99D-16).
    inline constexpr eosio::name CONSUME_BY_MEMBER      = "o.mkt.consum"_n;   ///< Возврат паевого взноса имуществом по акту выдачи (BURN с w.mkt.order, Dr 80 / Cr 10 — паевой фонд уменьшается на стоимость переданного имущества по протоколу совета). Ставится только закрывающей подписью председателя участка (issueact2).
    inline constexpr eosio::name RETURN_BY_MEMBER       = "o.mkt.return"_n;   ///< Отмена сделки по гарантийному возврату по решению совета — compensating forward к CONSUME_BY_MEMBER (ISSUE ∅ → w.mkt.share, Dr 10 / Cr 80 — восстановление паевого на свободном паевом «Стола заказов» и возврат имущества на склад). Реверты ledger2::revert в Столе заказов не используются.
    inline constexpr eosio::name WRITE_OFF_PERISHABLE   = "o.mkt.wroff"_n;    ///< Утилизация скоропорта со склада (NONE Dr 91 / Cr 10). По протоколу совета. Порча запаса выбывает в прочие расходы тем же путём, что уценка (решение владельца 10.09.2026, задача 99D-15): счёт 86 двигают только операции с кошельками, а закрытие 91 — отдельное решение.
    inline constexpr eosio::name MARKDOWN_LOSS          = "o.mkt.loss"_n;     ///< Уценка при выдаче из остатка кооператива (NONE Dr 91 / Cr 10): разница между ценой прибытия и фактической ценой выдачи выбывает со склада в прочие расходы. Вместе с o.mkt.consum даёт выбытие по полной стоимости прибытия — на счёте 10 ничего не зависает.
    inline constexpr eosio::name SECURE_PART_LOCK       = "o.mkt.fee"_n;      ///< Обеспечительная часть паевого взноса под заказ со свободного паевого «Стола заказов» (TRANSFER w.mkt.share → w.mkt.fee, без Dr/Cr — оба на 80). createorder, stockorder и доплата по факту на issueact2; сумма считается от единой ставки кооператива и фиксируется полем Order.membership_fee.
    inline constexpr eosio::name SECURE_PART_REFUND     = "o.mkt.refund"_n;   ///< Возврат неиспользованной обеспечительной части на свободный паевой «Стола заказов» (TRANSFER w.mkt.fee → w.mkt.share, без Dr/Cr — оба на 80). Отмена — полностью, недовыдача — пропорционально факту, отказ после акцепта — половина.
    inline constexpr eosio::name REFUSAL_PENALTY        = "o.mkt.penal"_n;    ///< Удержание 50% тела заказа при отказе пайщика от получения после акцепта поставщиком (TRANSFER w.mkt.order → w.mkt.due, без Dr/Cr — оба на 80). Удержанное остаётся паевым до списания в членский взнос по условиям ЦПП (o.mkt.charge); имущество остаётся на складе участка; вторая половина возвращается пайщику (o.mkt.unlock + o.mkt.refund).
    inline constexpr eosio::name RECALL_SHARE           = "o.mkt.recall"_n;   ///< Консолидация свободного паевого «Стола заказов» в общий паевой Цифрового кошелька при выходе пайщика из кооператива (TRANSFER w.mkt.share → w.wal.share, без Dr/Cr — оба на 80); зовёт registrator (exit_helpers).
    inline constexpr eosio::name EXIT_DUE_TO_POOL       = "o.mkt.exfee"_n;    ///< Остаток обеспечительной части к списанию при выходе пайщика из кооператива (TRANSFER w.mkt.due → w.mkt.fee, без Dr/Cr — оба на 80): по условиям ЦПП списывается в членский взнос немедленно (решение владельца 31.10.2026, задача 99D-18). Транзит: той же транзакцией o.brn.common (Дт 80 / Кт 86) зачисляет его в общий кошелёк участка, к которому прикреплён пайщик; без участка остаётся в пуле. Зовёт registrator, когда выход состоялся (completexit, confirmexit без выплаты).
    inline constexpr eosio::name CLAIM_SUPPLIER         = "o.mkt.claim"_n;    ///< Гарантийная претензия поставщику выставлена по решению совета об отмене сделки (ISSUE ∅ → w.mkt.claim по поставщику, без проводки — до признания претензия не актив). По умолчанию поставщик не согласен: сумма остаётся здесь как основание для иска. Сумма — стоимость возвращённого имущества.
    inline constexpr eosio::name ADMIT_CLAIM            = "o.mkt.admit"_n;    ///< Поставщик признал претензию: TRANSFER w.mkt.claim → w.mkt.debt, Dr 76 / Cr 91 — дебиторка поставщика признана прочим доходом; далее гасится удержанием из выплат.
    inline constexpr eosio::name DEDUCT_DEBT            = "o.mkt.deduct"_n;   ///< Удержание признанного гарантийного долга из выплаты поставщику (BURN с w.mkt.debt, без проводки: обязательство перед поставщиком и его дебиторка на одном счёте 76 сворачиваются). Идёт в нитке заказа при инициации выплаты (`payout`) вместе с OFFSET_PAYABLE на ту же сумму.
    inline constexpr eosio::name SECURE_TO_DUE          = "o.mkt.todue"_n;    ///< Обеспечительная часть к списанию (TRANSFER w.mkt.fee → w.mkt.due по заказчику, без Dr/Cr — оба на 80). issueact2 — факт обеспечительной части выданного заказа; отказ после акцепта — удержанная половина. Задача 99D-18.
    inline constexpr eosio::name CHARGE_DUE             = "o.mkt.charge"_n;   ///< Списание обеспечительной части в членский взнос по условиям ЦПП (TRANSFER w.mkt.due → w.mkt.fee, без Dr/Cr). Первая нога действия chargeperiod — нитка p.mkt.due строки счётчика пайщика за период; вторая — o.brn.common (w.mkt.fee → w.brn.common, Дт 80 / Кт 86). Сколько списать, контракт берёт из своих счётчиков (задача 99D-33), узел называет только пайщика, участок и период.
    inline constexpr eosio::name DUE_TO_SHARE           = "o.mkt.undue"_n;    ///< Возврат обеспечительной части за возвращённое имущество при гарантийном возврате (TRANSFER w.mkt.due → w.mkt.share, без Dr/Cr — оба на 80). Списания до конца гарантийного срока нет, поэтому сумма всегда на w.mkt.due.
    inline constexpr eosio::name INITIATOR_SHARE        = "o.mkt.initr"_n;    ///< Вознаграждение инициатора участка из экономии месяца (TRANSFER w.mkt.fee → w.mkt.invest по инициатору, без Dr/Cr — паевой переходит между пайщиками внутри 80; решение владельца 03.11.2026). Третья нога chargeperiod после o.mkt.charge; получатель — из строки прогона kuperiods. Задача 99D-21.
    inline constexpr eosio::name RETURN_DUE             = "o.mkt.retdue"_n;   ///< Возврат части обеспечительной части паевого взноса пайщику по итогу месяца участка (TRANSFER w.mkt.due → w.mkt.share, без Dr/Cr — оба на 80). Остаток после частей участку, фондам и инициатору по ставкам прогона; средства остаются паевыми в Столе заказов и идут на следующие заказы. Задача 99D-21.
    // Инвестиционный этап участка (задача 99D-27, решения владельца 06–07.11.2026).
    inline constexpr eosio::name INVEST_MONEY           = "o.mkt.inv"_n;      ///< Трансляция паевого взноса инициатора в договор участия в хозяйственной деятельности по участку (TRANSFER w.wal.share → w.mkt.invest, без Dr/Cr — оба на 80). По заявлению 1119.
    inline constexpr eosio::name INVEST_PROPERTY        = "o.mkt.iprop"_n;    ///< Приём имущества паевым взносом инициатора в кооперативный участок (ISSUE w.mkt.invest, Дт 10 / Кт 80) по акту 1122 после решения совета.
    inline constexpr eosio::name INVEST_POOL_FUND       = "o.mkt.ipool"_n;    ///< Выделение средств инициаторов под расход или материальную помощь участка (ISSUE w.mkt.ipool, без Dr/Cr — деньги на 51 с паевого взноса инициатора).
    inline constexpr eosio::name INVEST_POOL_UNFUND     = "o.mkt.iunpl"_n;  ///< Возврат невыделенного остатка средств инициаторов из пула (BURN w.mkt.ipool, без Dr/Cr) — отклонение записки или остаток после расхода.
    inline constexpr eosio::name INVEST_REPAY           = "o.mkt.repay"_n;    ///< Возмещение паевых взносов инициаторов из экономии месяца участка (TRANSFER w.mkt.fee → w.mkt.repay участка, Дт 80 / Кт 86): доля инициаторов в обеспечительной части становится членским взносом. Заменяет o.mkt.initr, пока паевые взносы участка не возвращены; нога chargeperiod.
    inline constexpr eosio::name SOCIAL_FUND            = "o.mkt.social"_n;   ///< Вторые 38,2 % экономии месяца участка — в фонд социально-экономического взаимодействия и социального обеспечения по участку (TRANSFER w.mkt.fee → w.fnd.social участка, Дт 80 / Кт 86; username = braname): остаток после доли пайщиков, фондов накопления и доли инициатора становится членским взносом. Нога chargeperiod (решение владельца 16.11.2026).
    inline constexpr eosio::name INVEST_REPAY_SURPLUS   = "o.mkt.rpsurp"_n;   ///< Переплата возмещения на границе завершения возврата — участку (TRANSFER w.mkt.repay → w.brn.common, без Dr/Cr — оба на 86, username = braname).
    inline constexpr eosio::name INVEST_COST_COVER      = "o.mkt.icover"_n;   ///< Погашение расходов и помощи участка, оплаченных деньгами инициаторов, членскими взносами (только проводка Дт 86 / Кт 26, без кошельков). Доля денег в базе возврата из o.mkt.repay; имущество остаётся на 10 и не гасится. Решение владельца 09.11.2026, бухгалтер подтвердила 10.11.2026.
    inline constexpr eosio::name INVEST_COST_UNCOVER    = "o.mkt.iuncov"_n;   ///< Сторно погашения 26 на денежную долю переплаты возмещения, переведённой участку (только проводка Дт 26 / Кт 86, без кошельков).
    inline constexpr eosio::name INVEST_BACK            = "o.mkt.iback"_n;    ///< Трансляция возвращённого и неиспользованного паевого взноса инициатора в главный паевой (TRANSFER w.mkt.invest → w.wal.share, без Dr/Cr — оба на 80) по заявлению 1123.
    inline constexpr eosio::name INVEST_EXIT            = "o.mkt.iexit"_n;    ///< Перенос паевого взноса инициатора на главный паевой при выходе из кооператива (TRANSFER w.mkt.invest → w.wal.share, без Dr/Cr — оба на 80); зовёт registrator.
    // Оплата расходов и материальной помощи участка из пула средств инициаторов
    // (задача 99D-28): счёт 26 «Общехозяйственные расходы» (решение владельца
    // 09.11.2026, бухгалтер подтвердила 10.11.2026; прежде — 08).
    inline constexpr eosio::name INVEST_EXPENSE_ADVANCE   = "o.mkt.iadv"_n;   ///< Выдача аванса под отчёт по расходу участка из пула инициаторов (TRANSFER w.mkt.ipool → w.exp.adv, Дт 26 / Кт 51).
    inline constexpr eosio::name INVEST_EXPENSE_DIRECT    = "o.mkt.idir"_n;   ///< Оплата расхода участка из пула инициаторов по реквизитам (BURN w.mkt.ipool, Дт 26 / Кт 51).
    inline constexpr eosio::name INVEST_EXPENSE_REPORT    = "o.mkt.irpt"_n;   ///< Закрытие подотчёта по расходу из пула инициаторов (BURN w.exp.adv, без проводки — Дт 26 / Кт 51 сделан при выдаче аванса).
    inline constexpr eosio::name INVEST_EXPENSE_RETURN    = "o.mkt.iret"_n;   ///< Возврат неиспользованного аванса в пул инициаторов (TRANSFER w.exp.adv → w.mkt.ipool, Дт 51 / Кт 26).
    inline constexpr eosio::name INVEST_EXPENSE_OVERSPEND = "o.mkt.iovr"_n;   ///< Доплата сверх аванса из пула инициаторов (TRANSFER w.mkt.ipool → w.exp.adv, Дт 26 / Кт 51).
    inline constexpr eosio::name INVEST_AID               = "o.mkt.iaid"_n;   ///< Материальная помощь из пула инициаторов участка, сумма к выплате за вычетом налога (BURN w.mkt.ipool, Дт 26 / Кт 51).
    inline constexpr eosio::name INVEST_AID_TAX           = "o.mkt.iaidtx"_n; ///< Удержание НДФЛ из материальной помощи, выплаченной из пула инициаторов (TRANSFER w.mkt.ipool → w.sov.ndfl, Дт 26 / Кт 68).
  }

  // edubridge — ЦПП «Образование» (приложение «Образовательный мост»).
  namespace edubridge {
    inline constexpr eosio::name CONVERT_TO_EDU_MEMBER = "o.edu.conv"_n;  ///< Конвертация паевого взноса в членский взнос ЦПП «Образование» по заявлению пайщика (TRANSFER w.wal.share → w.edu.member, Dr 80 / Cr 86). Зеркало o.mkt.conv: единственный путь паевой→членский в программе.
    inline constexpr eosio::name COLLECT_EDU_FEE       = "o.edu.fee"_n;   ///< Списание членского взноса ученика в фонд программы при открытии и продлении подписки (TRANSFER w.edu.member → w.edu.fund, без Dr/Cr — оба на 86). Образец — o.mkt.fee «Стола заказов»; основание — Положение ЦПП «Образование», п. 4.2.2: стоимость подписки уходит в распоряжение общества.
    inline constexpr eosio::name LOCK_FEE              = "o.edu.lock"_n;   ///< Удержание взноса до конца гарантийного срока курса (TRANSFER w.edu.fund → w.edu.escrow, без Dr/Cr — оба на 86). Выполняется сразу после o.edu.fee, пока срок идёт: участник вправе закрыть подписку и получить возврат, поэтому на расходы программы этот взнос не идёт.
    inline constexpr eosio::name UNLOCK_FEE            = "o.edu.unlock"_n; ///< Разблокировка удержанного взноса (TRANSFER w.edu.escrow → w.edu.fund, без Dr/Cr — оба на 86). Гарантийный срок курса истёк — взнос становится свободными средствами программы; при отмене и закрытии подписки удержанное возвращается в фонд тем же ходом, и возврат участнику идёт уже из фонда.
    inline constexpr eosio::name ALLOT_TEACHER_RESERVE = "o.edu.allot"_n;  ///< Выделение доли себестоимости собранного взноса в резерв выплат преподавателям (TRANSFER w.edu.fund → w.edu.teach, без Dr/Cr — оба на 86). Выполняется сразу после o.edu.fee: в фонде остаются свободные средства программы, из которых идут расходы, в резерве — обещанное преподавателям за оплаченные занятия.
    inline constexpr eosio::name FREE_TEACHER_RESERVE  = "o.edu.free"_n;   ///< Высвобождение резерва выплат преподавателям обратно в фонд программы (TRANSFER w.edu.teach → w.edu.fund, без Dr/Cr — оба на 86). Подписка отменена, оплаченные занятия не состоятся: зарезервированное под них возвращается в фонд, откуда идёт возврат ученику.
    inline constexpr eosio::name SETTLE_TEACHER_RESERVE = "o.edu.settle"_n; ///< Расчёт с преподавателем за счёт резерва при приёме его результата (BURN с w.edu.teach, без Dr/Cr). Обязательство программы перед преподавателем исполнено: стоимость результата зачислена ему паевым взносом (o.edu.ridshr), и зарезервированные под неё средства перестают числиться за программой.
    inline constexpr eosio::name REFUND_FEE            = "o.edu.refund"_n; ///< Возврат членского взноса ученику из фонда программы (TRANSFER w.edu.fund → w.edu.member, без Dr/Cr — оба на 86). Основания в Положении ЦПП: отмена до активации курса — полная стоимость, отмена по недобору — полная, отказ в ходе подписки — половина остаточной стоимости.
    inline constexpr eosio::name RETURN_TO_SHARE       = "o.edu.retshr"_n; ///< Перевод членского взноса программы обратно в паевой (TRANSFER w.edu.member → w.wal.share, Dr 86 / Cr 80). Точная инверсия o.edu.conv: возврат по недобору идёт на паевой сразу, остаток кошелька ЦПП — по заявлению ученика с согласованием кооператива.
    inline constexpr eosio::name EXPENSE_FUND          = "o.edu.expfnd"_n; ///< Выделение средств программы под расход (TRANSFER w.edu.fund → w.edu.expns, без Dr/Cr — внутри 86). Выполняется при создании служебной записки: сумма расхода уходит из фонда в пул расходов программы.
    inline constexpr eosio::name EXPENSE_UNFUND        = "o.edu.expunf"_n; ///< Возврат неизрасходованного из пула расходов программы в фонд (TRANSFER w.edu.expns → w.edu.fund, без Dr/Cr — внутри 86). Совет отклонил расход либо расход закрыт на сумму меньше запланированной.
    inline constexpr eosio::name EXPENSE_SPEND         = "o.edu.spend"_n;  ///< Прямая оплата расхода программы по реквизитам получателя (BURN с w.edu.expns, Dr 86 / Cr 51 — выплата с расчётного счёта после подтверждения кассиром). Роль `direct` в наборе шасси расходов программы.
    inline constexpr eosio::name EXPENSE_ADVANCE       = "o.edu.expadv"_n; ///< Выдача аванса под отчёт по расходу программы (TRANSFER w.edu.expns → w.exp.adv, Dr 86 / Cr 51; username = получатель аванса). Роль `advance` в наборе шасси расходов программы.
    inline constexpr eosio::name EXPENSE_REPORT        = "o.edu.exprpt"_n; ///< Закрытие подотчёта по расходу программы отчётом с чеками (BURN с w.exp.adv, без Dr/Cr — проводка сделана при выдаче аванса). Роль `report` в наборе шасси расходов программы.
    inline constexpr eosio::name EXPENSE_RETURN        = "o.edu.expret"_n; ///< Возврат неиспользованного аванса в пул расходов программы (TRANSFER w.exp.adv → w.edu.expns, Dr 51 / Cr 86 — деньги вернулись на расчётный счёт). Роль `refund` в наборе шасси расходов программы.
    inline constexpr eosio::name EXPENSE_OVERSPEND     = "o.edu.expovr"_n; ///< Доплата сверх выданного аванса по расходу программы (TRANSFER w.edu.expns → w.exp.adv, Dr 86 / Cr 51). Роль `overspend` в наборе шасси расходов программы.
    inline constexpr eosio::name EXPENSE_TO_FUND       = "o.edu.tofund"_n; ///< Направление расхода программы «Образование» в фонд обеспечения хозяйственной деятельности (TRANSFER w.edu.expns → w.sov.expns, без Dr/Cr — внутри 86). Первая нога выплаты: расход выходит из кооператива только с кошелька фонда (задача 99D-25).
    inline constexpr eosio::name EXPENSE_FROM_FUND     = "o.edu.fmfund"_n; ///< Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов программы (TRANSFER w.sov.expns → w.edu.expns, без Dr/Cr — внутри 86). Вторая нога возврата после o.edu.expret.
    inline constexpr eosio::name HOLD_EDU_RID          = "o.edu.hold"_n;  ///< Приём материалов занятия на ответственное хранение (ISSUE → w.edu.hold, Dr 08 / Cr 76). Материалы переданы кооперативу как объект и весь гарантийный срок курса числятся за преподавателем: актив лежит на 08, источник — обязательство перед ним на 76. Эталон — o.cap.commit «Благороста»: коммит встаёт на 08 против обязательства на 76, паевой фонд признаётся позже отдельной операцией.
    inline constexpr eosio::name ACCEPT_EDU_RID        = "o.edu.rid"_n;   ///< Приём результата интеллектуальной деятельности преподавателя в состав нематериальных активов по решению совета и акту (без кошельков, Dr 04 / Cr 08). Зеркало o.cap.accept: хранение на 08 закрывается, РИД встаёт на 04. Вторая нога приёма — o.edu.ridshr.
    inline constexpr eosio::name SETTLE_EDU_RID        = "o.edu.ridshr"_n; ///< Зачисление паевого взноса преподавателю по принятому РИД (TRANSFER w.edu.hold → w.edu.share, Dr 76 / Cr 80). Обязательство перед преподавателем гасится признанием паевого фонда; сумма ложится на паевой кошелёк программы — баланс договора участия в хозяйственной деятельности.
    inline constexpr eosio::name WITHDRAW_EDU_SHARE    = "o.edu.wthshr"_n; ///< Трансляция паевого взноса преподавателя из ЦПП «Образование» в ЦПП «Цифровой Кошелёк» по его заявлению (TRANSFER w.edu.share → w.wal.share, без Dr/Cr — оба на 80). Зеркало o.cap.wthcap «Благороста»; возврат паевого взноса идёт уже с главного паевого кошелька штатным createwthd. Этой же операцией остаток переносится при выходе из кооператива.
    inline constexpr eosio::name RELEASE_EDU_RID       = "o.edu.retrid"_n; ///< Снятие материалов с ответственного хранения при рекламации и отказе совета (BURN с w.edu.hold, Dr 76 / Cr 08). Обязательство и актив закрываются встречно, материалы возвращаются преподавателю, паевой фонд остаётся нетронутым.
  }

  // branch — экономика кооперативного участка (requirement b6).
  namespace branch {
    inline constexpr eosio::name DISTRIBUTE_PERSONAL = "o.brn.person"_n;  ///< Распределение доверенному/председателю КУ при ручном распределении председателем (TRANSFER w.brn.pool → w.brn.person, без Dr/Cr — внутри 86). Доля = вес/Σвесов из реестра весов branch::weights; вторая нога двухходовки после o.brn.release.
    inline constexpr eosio::name DISTRIBUTE_COMMON   = "o.brn.common"_n;  ///< Зачисление членского взноса в общий кошелёк КУ (TRANSFER w.mkt.fee → w.brn.common, Дт 80 / Кт 86; username = braname КУ): обеспечительная часть паевого взноса «Стола заказов» становится членским взносом при списании по условиям ЦПП (chargedue) и при выходе пайщика. Вызывается branch::accrue инлайн от контракта-источника.
    inline constexpr eosio::name RETURN_FEE_FROM_COMMON = "o.brn.retfee"_n; ///< Сторно зачисления из общего кошелька КУ в пул обеспечительной части (TRANSFER w.brn.common → w.mkt.fee, Дт 86 / Кт 80; username = braname КУ) — точная инверсия DISTRIBUTE_COMMON. С задачи 99D-18 Стол заказов её не вызывает: гарантийный возврат идёт до списания, обеспечительная часть возвращается с w.mkt.due. Вызывается branch::retfee инлайн от контракта-источника.
    inline constexpr eosio::name RELEASE_FROM_COMMON = "o.brn.release"_n; ///< Изъятие из общего кошелька КУ в транзитный пул ручного распределения (TRANSFER w.brn.common → w.brn.pool, без Dr/Cr — внутри 86; username = braname). Первая нога двухходовки распределения: один username на операцию — поэтому common→person идёт через COOPERATIVE-транзит w.brn.pool.
    inline constexpr eosio::name SPEND_COMMON        = "o.brn.spend"_n;   ///< Прямая оплата расхода кооперативного участка по реквизитам получателя (BURN с w.brn.expns, Dr 86 / Cr 51 — выплата с расчётного счёта после подтверждения кассиром). Роль `direct` в наборе шасси расходов для КУ; средства попадают в пул расходов при создании служебной записки (o.brn.expfnd).
    inline constexpr eosio::name EXPENSE_FUND        = "o.brn.expfnd"_n;  ///< Выделение средств участка под расход (TRANSFER w.brn.common → w.brn.expns, без Dr/Cr — внутри 86; username = braname). Выполняется при создании служебной записки: сумма расхода уходит из общего кошелька в пул расходов и перестаёт быть доступной распределению.
    inline constexpr eosio::name EXPENSE_UNFUND      = "o.brn.expunf"_n;  ///< Возврат неизрасходованных средств из пула расходов в общий кошелёк участка (TRANSFER w.brn.expns → w.brn.common, без Dr/Cr — внутри 86; username = braname). Инверсия o.brn.expfnd: совет отклонил расход либо расход закрыт на сумму меньше запланированной.
    inline constexpr eosio::name EXPENSE_ADVANCE     = "o.brn.expadv"_n;  ///< Выдача аванса под отчёт по расходу участка (TRANSFER w.brn.expns → w.exp.adv, Dr 86 / Cr 51 — деньги ушли с расчётного счёта получателю; username = получатель аванса). Роль `advance` в наборе шасси расходов для КУ.
    inline constexpr eosio::name EXPENSE_REPORT      = "o.brn.exprpt"_n;  ///< Закрытие подотчёта по расходу участка отчётом с чеками (BURN с w.exp.adv, без Dr/Cr — проводка Dr 86 / Cr 51 уже сделана при выдаче аванса). Роль `report` в наборе шасси расходов для КУ.
    inline constexpr eosio::name EXPENSE_RETURN      = "o.brn.expret"_n;  ///< Возврат неиспользованного аванса под отчёт в пул расходов участка (TRANSFER w.exp.adv → w.brn.expns, Dr 51 / Cr 86 — деньги вернулись на расчётный счёт). Роль `refund` в наборе шасси расходов для КУ.
    inline constexpr eosio::name EXPENSE_OVERSPEND   = "o.brn.expovr"_n;  ///< Доплата сверх выданного аванса по расходу участка (TRANSFER w.brn.expns → w.exp.adv, Dr 86 / Cr 51). Роль `overspend` в наборе шасси расходов для КУ; сразу за ней шасси закрывает подотчёт отчётом.
    inline constexpr eosio::name FINANCIAL_AID       = "o.brn.aid"_n;     ///< Материальная помощь доверенному КУ, сумма К ВЫПЛАТЕ за вычетом налога (BURN с w.brn.person, Dr 86 / Cr 51 — выплата с расчётного счёта по заявлению, после подтверждения кассиром). Парная операция удержания — FINANCIAL_AID_TAX, применяется той же транзакцией.
    inline constexpr eosio::name EXPENSE_TO_FUND     = "o.brn.tofund"_n;  ///< Направление расхода участка в фонд обеспечения хозяйственной деятельности (TRANSFER w.brn.expns → w.sov.expns, без Dr/Cr — внутри 86). Первая нога выплаты: расход выходит из кооператива только с кошелька фонда (задача 99D-25).
    inline constexpr eosio::name EXPENSE_FROM_FUND   = "o.brn.fmfund"_n;  ///< Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов участка (TRANSFER w.sov.expns → w.brn.expns, без Dr/Cr — внутри 86). Вторая нога возврата после o.brn.expret.
    inline constexpr eosio::name AID_REQUEST         = "o.brn.aidreq"_n;  ///< Заявление на материальную помощь подано: сумма заявления переходит с персонального кошелька на кошелёк заявлений (TRANSFER w.brn.person → w.brn.aidreq, без Dr/Cr — внутри 86). Свободные средства уменьшаются сразу (решение владельца 08.11.2026).
    inline constexpr eosio::name AID_RETURN          = "o.brn.aidret"_n;  ///< Совет отказал в материальной помощи: сумма заявления возвращается на персональный кошелёк (TRANSFER w.brn.aidreq → w.brn.person, без Dr/Cr — внутри 86).
    inline constexpr eosio::name AID_TO_FUND         = "o.brn.aidfnd"_n;  ///< Направление материальной помощи в фонд социально-экономического взаимодействия и социального обеспечения (TRANSFER w.brn.aidreq → w.fnd.mutual, без Dr/Cr — внутри 86). Первая нога выплаты: сумма на руки выходит из кооператива только с кошелька фонда (задача 99D-25); разрез по получателю остаётся на w.brn.person.
    inline constexpr eosio::name FINANCIAL_AID_TAX   = "o.brn.aidtax"_n;  ///< Удержание НДФЛ из материальной помощи (TRANSFER w.brn.aidreq → w.sov.ndfl, Dr 86 / Cr 68). Кооператив — налоговый агент: с кошелька получателя списывается вся сумма заявления, на руки выплачивается остаток. Деньги при этом с расчётного счёта не списываются — обязательство висит на 68 до платежа в бюджет (TAX_PAYMENT).
  }

  // fund — фонды накопления кооператива (задачи 99D-19 и 99D-25, решения владельца 02–03.11.2026).
  // Каждому фонду — своя операция и свой кошелёк: кошелёк и есть субсчёт фонда.
  namespace fund {
    inline constexpr eosio::name ACCRUE_INDIVISIBLE  = "o.fnd.indiv"_n;  ///< Отчисление в неделимый фонд из членского взноса участка (TRANSFER w.mkt.fee → w.fnd.indiv, Дт 80 / Кт 86). Зовёт только fund::accrue инлайн от контракта-источника, доля — по проценту фонда, в нитке процесса источника (списание обеспечительной части — p.mkt.supply по хэшу заказа).
    inline constexpr eosio::name ACCRUE_RESERVE      = "o.fnd.resrv"_n;  ///< Отчисление в резервный фонд из членского взноса участка (TRANSFER w.mkt.fee → w.fnd.resrv, Дт 80 / Кт 86). Тот же путь.
    inline constexpr eosio::name ACCRUE_DEVELOPMENT  = "o.fnd.devel"_n;  ///< Отчисление в фонд развития кооперации из членского взноса участка (TRANSFER w.mkt.fee → w.fnd.devel, Дт 80 / Кт 86). Тот же путь; остаток округления деления достаётся последнему фонду по порядку.
  }

  // soviet
  namespace soviet {
    inline constexpr eosio::name CONVERT_AXN      = "o.sov.axncnv"_n;   ///< Трансляция паевого взноса в членский (Dr 80 / Cr 86, TRANSFER SHARE_FUND_PAY → DELEGATE_FEES).
    inline constexpr eosio::name TAX_PAYMENT      = "o.sov.taxpay"_n;   ///< Перечисление удержанного НДФЛ в бюджет единым налоговым платежом (BURN с w.sov.ndfl, Dr 68 / Cr 51). Инициирует бухгалтер, подтверждает кассир; сумма не может превышать остаток кошелька — перечислить больше удержанного налоговый агент не вправе. Префикс кооперативный, а не программы-источника: в один кошелёк стекаются удержания любой программы, выплатившей доход физлицу.
    // Расходы кооператива (не участка и не программы): деньги лежат в пуле
    // расходов кооператива w.sov.budget, выплата идёт транзитом через фонд
    // обеспечения хозяйственной деятельности w.sov.expns — как у участков и
    // программ (решение владельца 05.11.2026, задача 99D-26: фонд — только транзит).
    inline constexpr eosio::name EXPENSE_TO_FUND  = "o.sov.tofund"_n;   ///< Направление расхода кооператива в фонд обеспечения хозяйственной деятельности (TRANSFER w.sov.budget → w.sov.expns, без Dr/Cr — внутри 86). Первая нога выплаты.
    inline constexpr eosio::name EXPENSE_FROM_FUND = "o.sov.fmfund"_n;  ///< Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов кооператива (TRANSFER w.sov.expns → w.sov.budget, без Dr/Cr — внутри 86). Вторая нога возврата после o.sov.expret.
    inline constexpr eosio::name EXPENSE_SPEND    = "o.sov.spend"_n;    ///< Прямая оплата расхода кооператива по реквизитам получателя (BURN с w.sov.expns, Дт 86 / Кт 51). Роль `direct` в наборе шасси.
    inline constexpr eosio::name EXPENSE_ADVANCE  = "o.sov.expadv"_n;   ///< Выдача аванса под отчёт по расходу кооператива (TRANSFER w.sov.expns → w.exp.adv, Дт 86 / Кт 51). Роль `advance`.
    inline constexpr eosio::name EXPENSE_REPORT   = "o.sov.exprpt"_n;   ///< Закрытие подотчёта по расходу кооператива отчётом с чеками (BURN с w.exp.adv, без Dr/Cr). Роль `report`.
    inline constexpr eosio::name EXPENSE_RETURN   = "o.sov.expret"_n;   ///< Возврат неиспользованного аванса по расходу кооператива (TRANSFER w.exp.adv → w.sov.expns, Дт 51 / Кт 86). Роль `refund`.
    inline constexpr eosio::name EXPENSE_OVERSPEND = "o.sov.expovr"_n;  ///< Доплата сверх выданного аванса по расходу кооператива (TRANSFER w.sov.expns → w.exp.adv, Дт 86 / Кт 51). Роль `overspend`.
  }

  // expense — шасси расходов (MVP: только Благорост; хозрасходы из членских — отдельный эпик).
  //
  // Принципы (см. components/desktop/extensions/expenses/NAMING-C28-28.md):
  //   - Контракт `expense` универсальный: operation_code передаётся в payload.
  //   - Источник оплат — КООПЕРАТИВНЫЙ пул расходов (PROGRAM_EXPENSE_POOL),
  //     пополняемый o.cap.pgtop; личные L3-кошельки пайщиков (w.cap.blago)
  //     при оплатах СЗ не изменяются.
  //   - При расходе из Благороста паевой фонд (80) НЕ трогается: меняется только форма
  //     актива 51 → 08 (Дт 08 / Кт 51 для обеих механик).
  //   - ADVANCE-отчёт (`o.exp.advrpt`) НЕ создаёт новой бухпроводки: проводка уже
  //     сделана на `o.exp.blgadv` при выдаче.
  //   - Callback на финализацию — переменная (`callback{contract, action, data}`),
  //     заполняется при `expense::createexp`; expense ничего не знает про capital.
  namespace expense {
    inline constexpr eosio::name BLAGO_ADVANCE    = "o.exp.blgadv"_n;   ///< Выдача подотчётных из пула расходов (TRANSFER PROGRAM_EXPENSE_POOL → ADVANCE_HOLD, Dr 08 / Cr 51).
    inline constexpr eosio::name BLAGO_DIRECT     = "o.exp.blgdir"_n;   ///< Прямая оплата из пула расходов (BURN PROGRAM_EXPENSE_POOL, Dr 08 / Cr 51).
    inline constexpr eosio::name ADVANCE_REPORT   = "o.exp.advrpt"_n;   ///< Закрытие подотчёта пайщика (BURN ADVANCE_HOLD, без бухпроводки — canal 08/51 уже сделан на blgadv).
    inline constexpr eosio::name ADVANCE_RETURN   = "o.exp.advret"_n;   ///< Возврат неиспользованного подотчёта (TRANSFER ADVANCE_HOLD → PROGRAM_EXPENSE_POOL, Dr 51 / Cr 08).
    inline constexpr eosio::name OVERSPEND        = "o.exp.over"_n;     ///< Доплата сверх подотчёта (TRANSFER PROGRAM_EXPENSE_POOL → ADVANCE_HOLD, Dr 08 / Cr 51); сразу за ней expense вызывает ADVANCE_REPORT.
  }

  // billing (Epic 12 — контракт billing)
  // ВНИМАНИЕ: имя константы НЕ `FUND` — `FUND` занят макросом `#define FUND "fund"`
  // в consts.hpp (имя контракта fund). Используем `CONVERT` (бэкенд-имя действия).
  namespace billing {
    inline constexpr eosio::name CONVERT    = "o.bil.fund"_n;  ///< Трансляция паевого взноса в членский на биллинг-кошелёк пайщика (Dr 80 / Cr 86, TRANSFER SHARE_FUND_PAY[username] → BILLING_FUND_PAY[username], оба USER_SHARED в леджере оператора).
    inline constexpr eosio::name PAY        = "o.bil.pay"_n;   ///< Оплата time-подписки членскими взносами (TRANSFER BILLING_FUND_PAY → INFRA_FEES, без Dr/Cr — реклассификация внутри 86).
    inline constexpr eosio::name CONVERT_TO_AXON = "o.bil.axn"_n;   ///< Epic 13 v5.1: конвертация членского взноса в AXON (TRANSFER BILLING_FUND_PAY[username] → BILLING_AXON_USED, без Dr/Cr — реклассификация внутри 86). Бездокументарно; реальный AXON эмитируется eosio::injection; повтор payment_hash отклоняется on-chain (anti-replay контракта billing).
  }

  // intercoop — Федерация v4.0 (клиринг по рёбрам в пределах лимита, задача 99D-3).
  // ВНИМАНИЕ: имя константы НЕ `FUND` — `FUND` занят макросом `#define FUND "fund"` в consts.hpp.
  namespace intercoop {
    inline constexpr eosio::name FUND_CLEARING = "o.ico.fund"_n;   ///< Финансирование главного паевого кошелька партнёра в пределах лимита ребра (Dr 76 / Cr 80, ISSUE → w.wal.share).
    inline constexpr eosio::name TRACK_DEBT    = "o.ico.debt"_n;   ///< Учёт клирингового обязательства партнёра на кошельке w.ico.clear (ISSUE → w.ico.clear, без Dr/Cr — проводка Дт 76 / Кт 80 сделана в o.ico.fund; держит выход через ExitWalletPolicy::BLOCKER).
    inline constexpr eosio::name OFFSET        = "o.ico.offset"_n; ///< Двусторонний зачёт встречных обязательств по Акту сверки (BURN с w.ico.clear, без Dr/Cr — встречные требования на счёте 76 сворачиваются).
    inline constexpr eosio::name SETTLE        = "o.ico.settle"_n; ///< Погашение клирингового сальдо поступлением на расчётный счёт (BURN с w.ico.clear, Dr 51 / Cr 76).
    inline constexpr eosio::name SETTLE_PAY    = "o.ico.pay"_n;    ///< Погашение исходящего клирингового сальдо банковским платежом партнёру (NONE, Dr 76 / Cr 51).
    inline constexpr eosio::name SETTLE_RECV   = "o.ico.recv"_n;   ///< Погашение входящего клирингового сальдо банковским поступлением сверх остатка w.ico.clear (NONE, Dr 51 / Cr 76).
  }

  // migration (только из migrate.cpp)
  //
  // В OPERATION_REGISTRY включены **только** те транзиты, которые проводятся
  // через `ledger::accounts` (51/80/86). Программные кошельки soviet::progwallets
  // (Благорост, Генератор) мигрируются отдельным прямым `wallets2.emplace`
  // в migrate.cpp — БЕЗ бух-проводок, поскольку в legacy::ledger::accounts
  // этих сумм нет (soviet::progwallets и ledger::accounts — параллельные
  // системы учёта, не синхронизированные).
  namespace migration {
    inline constexpr eosio::name MIN_SHARE        = "o.mig.minshr"_n;   ///< Перенос: минимальный паевой взнос (Dr 51 / Cr 80, ISSUE MIN_SHARE_FUND).
    inline constexpr eosio::name SHARE            = "o.mig.share"_n;    ///< Перенос: остаток паевых деньгами (Dr 51 / Cr 80, ISSUE SHARE_FUND_PAY).
    inline constexpr eosio::name ENTRY            = "o.mig.entry"_n;    ///< Перенос: вступительные (Dr 51 / Cr 86, ISSUE ENTRANCE_FEES).
    inline constexpr eosio::name SPENT            = "o.mig.spent"_n;    ///< Перевод с фонда обеспечения хозяйственной деятельности расходов, произведённых до цифрового учёта (TRANSFER w.sov.expns → w.sov.expusd, без Dr/Cr — внутри 86). Сумма внесена миграцией 10.05.2026 остатком кошелька фонда, хотя уже потрачена; счета миграции сведены с бухгалтером и не меняются — операция закрывает транзитный кошелёк фонда и переносит остаток в нерасходуемый учётный кошелёк w.sov.expusd. Разовая, из ledger2::migrate (задача 99D-26).
    inline constexpr eosio::name SECURE_ORDER     = "o.mig.mktsec"_n;   ///< Перенос обеспечительной части невыданных заказов из общего пула w.mkt.fee на кошелёк пайщика w.mkt.secure (TRANSFER, без Dr/Cr — оба на 80); из marketplace::migrate.
    inline constexpr eosio::name SUPPLIER_PAYABLE = "o.mig.topay"_n;    ///< Перенос открытых обязательств перед поставщиками на кошелёк к оплате (ISSUE w.mkt.topay, без Dr/Cr — Кт 76 уже проведён приёмкой). Разовый, из marketplace::migrate (задача 99D-16).
  }

  // adjustment (ручные корректировки председателя)
  //
  // Не входят в OPERATION_REGISTRY: их параметры (wallet_from/to,
  // debit/credit_account_id) задаются динамически каждый вызов, что несовместимо
  // со static_assert проверками реестра. Выполняются отдельными actions:
  //   - ledger2::walmove — WALMOVE: перевод между кошельками одного бух.счёта;
  //   - ledger2::revert  — REVERSAL: зеркальная проводка по operation_id оригинала.
  // Для UI human_name → см. OPERATION_ADJUSTMENT_REGISTRY ниже.
  namespace adjustment {
    inline constexpr eosio::name WALMOVE  = "o.adj.walmove"_n;          ///< Перевод между кошельками внутри одного бух.счёта (без Dr/Cr).
    inline constexpr eosio::name REVERSAL = "o.adj.rev"_n;              ///< Откат операции: зеркальная проводка по operation_id.
  }

} // namespace operations

/**
 * @brief Элементарные операции по кошелькам (ADR-003).
 *
 * Семантика «без бухпроводок» — НЕ через отдельный walletop, а через пару
 * `(debit_account_id == 0, credit_account_id == 0)` на уровне записи реестра.
 * Compile-time правило `(debit==0) ⇔ (credit==0)` ловит смешанные пары.
 */
//
// Удаление BLOCK/UNBLOCK/BURN_BLOCKED (2026-05-24): механика «заблокированного»
// баланса упразднена. Резерв средств под заявку на возврат паевого теперь
// выражается переводом на отдельный кошелёк-резерв `w.wal.wpend` (TRANSFER),
// возврат резерва — обратным TRANSFER, завершение — BURN с резерва. Поле
// `blocked` в таблицах wallets2/userwallets оставлено deprecated (всегда 0
// после ledger2::migrate-свёртки) — физическое удаление поля = небезопасная
// смена layout таблицы на живых коопах, выносится в отдельный cleanup-деплой.
//
// Числовые значения ISSUE/TRANSFER/BURN/NONE СОХРАНЕНЫ (не перенумерованы),
// чтобы исторические op_code в blockchain_actions читались бэкендом без сдвига
// смысла (2 и 3 — бывшие BLOCK/UNBLOCK — больше не выдаются и невалидны на входе).
enum class WalletOp : uint8_t {
  ISSUE        = 0, ///< первичный вход средств на кошелёк wallet_to (wallet_from = empty)
  TRANSFER     = 1, ///< перемещение wallet_from → wallet_to (с Dr/Cr ИЛИ без — по парам account_id)
  BURN         = 4, ///< изъятие amount с wallet_from->available, без wallet_to. Покрывает оба кейса: (a) штатное сжигание как бизнес-операция в OPERATION_REGISTRY; (b) зеркало ISSUE при `ledger2::revert` (различие — через operation_code: `o.adj.rev` для adjustment-mirror).
  NONE         = 5, ///< только бухпроводка без перемещения средств (wallet_from = empty, wallet_to = empty, debit ≠ 0, credit ≠ 0). Покрывает кейсы внутрибалансовых проводок типа Dr 04 / Cr 08 (приём РИД в НМА), когда кошелёк уже на нужном программном фонде.
};

/**
 * @brief Описание одной именованной операции.
 *
 * Семантика полей по `wallet_op`:
 *   - ISSUE:   wallet_from = eosio::name{}, wallet_to = required.
 *   - TRANSFER: wallet_from = required, wallet_to = required (≠ from).
 *   - BURN: wallet_from = required, wallet_to = eosio::name{}.
 *
 * Семантика бух.проводки:
 *   - Без проводок: debit_account_id == 0 И credit_account_id == 0.
 *   - С проводкой:  оба ≠ 0, ≠ друг друга, оба из LEDGER2_ACCOUNT_MAP.
 *   - Смешанная пара (один == 0, второй ≠ 0) запрещена compile-time.
 */
struct OperationRegistryEntry {
  eosio::name    code;               ///< operation_code с префиксом `o.<contract>.<verb>`
  eosio::name    process_type;       ///< тип процесса с префиксом `p.<contract>.<noun>`
  WalletOp       wallet_op;
  eosio::name    wallet_from;        ///< пустое имя для ISSUE
  eosio::name    wallet_to;          ///< пустое имя для BURN
  uint64_t       debit_account_id;   ///< 0 если без бухпроводки (тогда credit_account_id тоже == 0)
  uint64_t       credit_account_id;  ///< 0 если без бухпроводки (тогда debit_account_id тоже == 0)
  const char*    human_name;
};

/**
 * @brief Хардкод-реестр именованных операций.
 *
 * Порядок записей не важен (линейный поиск в ledger2::apply).
 */
static constexpr OperationRegistryEntry OPERATION_REGISTRY[] = {
  // 1. Вступительный взнос: Dr 51 / Cr 86, ISSUE ENTRANCE_FEES
  { operations::registrator::PAY_ENTRANCE, processes::registrator::ACCEPT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::ENTRANCE_FEES,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::TARGET_RECEIPTS,
    "Внесение вступительного взноса пайщиком" },

  // 2. Минимальный паевой взнос (при регистрации): Dr 51 / Cr 80, ISSUE MIN_SHARE_FUND
  { operations::registrator::PUT_MINSHARE, processes::registrator::ACCEPT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::MIN_SHARE_FUND,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::SHARE_FUND,
    "Внесение минимального паевого взноса при регистрации" },

  // 2a. Приём регистрационного взноса кассой (поток через совет): Dr 51 / Cr 76, ISSUE REGISTRATION_PENDING.
  // Деньги получены, но взнос ещё не признан — висит на расчётах с пайщиком (76)
  // до решения совета. Сумма = вступительный + минимальный паевой.
  { operations::registrator::RECEIVE_PAYMENT, processes::registrator::ACCEPT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::REGISTRATION_PENDING,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::OTHER_SETTLEMENTS,
    "Приём регистрационного взноса в ожидание решения совета" },

  // 2b. Зачисление минимального паевого по решению совета: Dr 76 / Cr 80, TRANSFER REGISTRATION_PENDING → MIN_SHARE_FUND.
  { operations::registrator::SETTLE_MINSHARE, processes::registrator::ACCEPT, WalletOp::TRANSFER,
    ledger2_wallets::REGISTRATION_PENDING, ledger2_wallets::MIN_SHARE_FUND,
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::SHARE_FUND,
    "Зачисление минимального паевого взноса по решению совета" },

  // 2c. Зачисление вступительного по решению совета: Dr 76 / Cr 86, TRANSFER REGISTRATION_PENDING → ENTRANCE_FEES.
  { operations::registrator::SETTLE_ENTRANCE, processes::registrator::ACCEPT, WalletOp::TRANSFER,
    ledger2_wallets::REGISTRATION_PENDING, ledger2_wallets::ENTRANCE_FEES,
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::TARGET_RECEIPTS,
    "Зачисление вступительного взноса по решению совета" },

  // 2d. Возврат регистрационного взноса при отказе совета: Dr 76 / Cr 51, BURN REGISTRATION_PENDING.
  // Отдельный процесс p.reg.refund: приём взноса прерывается, начинается возврат.
  // Деньги уходят из системы (банковский перевод кандидату), получателя на цепи нет.
  { operations::registrator::REFUND, processes::registrator::REFUND, WalletOp::BURN,
    ledger2_wallets::REGISTRATION_PENDING, eosio::name{},
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Возврат регистрационного взноса при отказе совета" },

  // 2e. Перенос минимального паевого на главный при выходе из кооператива:
  // TRANSFER MIN_SHARE_FUND → SHARE_FUND_PAY (без Dr/Cr — оба кошелька на счёте 80).
  // Консолидирует минимальный паевой на главный, чтобы вернуть его вместе с
  // основным паевым через wallet-withdraw (o.wal.wthcpl, Дт 80 / Кт 51).
  { operations::registrator::MOVE_MINSHARE, processes::wallet::WITHDRAW, WalletOp::TRANSFER,
    ledger2_wallets::MIN_SHARE_FUND, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Перенос минимального паевого на главный при выходе из кооператива" },

  // 3. Внесение паевого взноса: Dr 51 / Cr 80, ISSUE SHARE_FUND_PAY
  { operations::wallet::COMPLETE_DEPOSIT, processes::wallet::DEPOSIT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::SHARE_FUND_PAY,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::SHARE_FUND,
    "Внесение пайщиком паевого взноса" },

  // 4. Возврат паевого взноса: Dr 80 / Cr 51, BURN WITHDRAW_PENDING.
  // Сжигание из кошелька-резерва (TRANSFER в резерв был на REQUEST_WITHDRAW):
  // деньги уходят из системы (банковский перевод пайщику), получателя на цепи нет.
  // Бухгалтерия: паевой фонд уменьшается (Дт 80), расчётный счёт уменьшается (Кт 51).
  { operations::wallet::COMPLETE_WITHDRAW, processes::wallet::WITHDRAW, WalletOp::BURN,
    ledger2_wallets::WITHDRAW_PENDING, eosio::name{},
    ledger2_accounts::SHARE_FUND, ledger2_accounts::BANK_ACCOUNT,
    "Возврат паевого взноса пайщику" },

  // 5. Импорт пайщика Благорост (offline): Dr 04 / Cr 80, ISSUE BLAGOROST_FUND (ADR-009: единый кошелёк программы).
  // Импорт фиксирует РИД-имущество пайщика как НМА — поэтому Dr 04, не Dr 51.
  // Денежные взносы в Благорост идут через `o.cap.invest` (TRANSFER SHARE_FUND_PAY → BLAGOROST_FUND).
  { operations::capital::IMPORT, processes::capital::IMPORT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::BLAGOROST_FUND,
    ledger2_accounts::INTANGIBLE_ASSETS, ledger2_accounts::SHARE_FUND,
    "Перенос паевого взноса по ЦПП «Благорост» из офлайн-учёта" },

  // 6. Инвестиция из Цифрового Кошелька в Благорост: TRANSFER SHARE_FUND_PAY → BLAGOROST_FUND (без Dr/Cr — оба счёта 80)
  { operations::capital::INVEST, processes::capital::INVEST, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::BLAGOROST_FUND,
    0, 0,
    "Внесение инвестиции в ЦПП «Благорост»" },

  // 7. Коммит РИД на ответственное хранение: Dr 08 / Cr 76, ISSUE GENERATOR_FUND
  // (ADR-009: единый кошелёк программы Генератор).
  //
  // Пересмотр 2026-09-20 (решение владельца): прежняя проводка кредитовала
  // паевой фонд (Cr 80) прямо на одобрении коммита мастером. Паевым взносом
  // результат становится по заявлению пайщика и решению совета, а до того он
  // остаётся переданным на хранение объектом, поэтому кредит идёт на 76 —
  // обязательство кооператива перед пайщиком. Паевой фонд признаётся на акте-2
  // (o.cap.ridshr, Dr 76 / Cr 80) — той же схемой, что и в ЦПП «Образование».
  { operations::capital::COMMIT_RID, processes::capital::RID, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::GENERATOR_FUND,
    ledger2_accounts::NON_CURRENT_INVESTMENTS, ledger2_accounts::OTHER_SETTLEMENTS,
    "Приём коммита РИД на ответственное хранение по программе «Генератор»" },

  // 8. Приём РИД в НМА: Dr 04 / Cr 08, NONE — кошелёк остаётся на GENERATOR_FUND.
  // Семантика: подписан акт-2, РИД принят как НМА (закрылся 08-й). Перемещение
  // кошелька (на ЦК или на Благорост) делается отдельным шагом — convertsegm,
  // после голосования сегмента.
  { operations::capital::ACCEPT_RID, processes::capital::RID, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::INTANGIBLE_ASSETS, ledger2_accounts::NON_CURRENT_INVESTMENTS,
    "Приём результата интеллектуальной деятельности в паевой фонд" },

  // 8². Признание паевого взноса пайщика по принятому РИД: Dr 76 / Cr 80, NONE —
  // кошелёк остаётся на GENERATOR_FUND до convertsegm. Вторая нога акта-2:
  // обязательство перед пайщиком, возникшее на коммите, гасится паевым фондом.
  // Инвариант программы: Σ COMMIT_RID (Cr 76) == Σ SETTLE_RID (Dr 76), то есть
  // 76 по программе «Генератор» закрывается в ноль, как и 08.
  { operations::capital::SETTLE_RID, processes::capital::RID, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::SHARE_FUND,
    "Внесение паевого взноса результатом интеллектуальной деятельности по программе «Генератор»" },

  // 9. Акт-2 имущественный паевой взнос: Dr 04 / Cr 80, ISSUE BLAGOROST_FUND (ADR-009).
  // Сейчас кооператив принимает взносом имуществом только объекты авторских
  // прав и ставит их сразу на нематериальные активы — Dr 04 (решение владельца
  // 04.11.2026). Прочее имущество (вещи на 08, 01, 10) — отдельной задачей.
  // Денежный паевой — через o.wal.depcpl или o.cap.invest.
  { operations::capital::ACCEPT_PROPERTY, processes::capital::PROPERTY, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::BLAGOROST_FUND,
    ledger2_accounts::INTANGIBLE_ASSETS, ledger2_accounts::SHARE_FUND,
    "Внесение имущественного паевого взноса по программе «Благорост»" },

  // 9a. Первичный учёт РИД-взноса: Dr 04 / Cr 80, ISSUE PREIMP_FUND.
  // Пайщик внёс РИД-имущество ДО перехода кооператива на электронный учёт.
  // Балансы фиксируются на отдельном кошельке `w.cap.preimp`, чтобы при
  // `capital::importcontr` их можно было обнулить через `o.cap.drppre` и
  // переоткрыть на полный объём через `o.cap.import` под единый Благорост-фонд.
  { operations::capital::PREIMP, processes::capital::PREIMP, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::PREIMP_FUND,
    ledger2_accounts::INTANGIBLE_ASSETS, ledger2_accounts::SHARE_FUND,
    "Постановка на учёт РИД-взноса до перехода на электронный учёт" },

  // 9b. Закрытие пред-импорт-учёта: Dr 80 / Cr 04, BURN PREIMP_FUND.
  // Вызывается из `capital::importcontr` ДО `o.cap.import`, если у пайщика
  // есть запись в `userwallets[w.cap.preimp]`. После закрытия `o.cap.import`
  // переоткрывает учёт на полный объём (включая возможную доплату).
  { operations::capital::DROP_PREIMP, processes::capital::IMPORT, WalletOp::BURN,
    ledger2_wallets::PREIMP_FUND, eosio::name{},
    ledger2_accounts::SHARE_FUND, ledger2_accounts::INTANGIBLE_ASSETS,
    "Закрытие пред-импорт-учёта РИД-взноса при переходе на электронный учёт" },

  // 10. Выдача беспроцентного займа пайщику: Dr 58 / Cr 51, ISSUE LOAN_ISSUED
  { operations::capital::LEND, processes::capital::DEBT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::LOAN_ISSUED,
    ledger2_accounts::FINANCIAL_INVESTMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Выдача пайщику беспроцентного займа" },

  // 11. Возврат займа по акту-2: Dr 80 / Cr 58, TRANSFER LOAN_ISSUED → SHARE_FUND_PAY
  { operations::capital::REPAY, processes::capital::RID, WalletOp::TRANSFER,
    ledger2_wallets::LOAN_ISSUED, ledger2_wallets::SHARE_FUND_PAY,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::FINANCIAL_INVESTMENTS,
    "Возврат беспроцентного займа пайщика по акту-2" },

  // 12a. p.mkt.supply: ИСТОРИЧЕСКАЯ — паевой резерв прямо с главного паевого
  //      (TRANSFER w.wal.share → w.mkt.order, без Dr/Cr). С задачи 99D-18 не
  //      проводится: резерв только со свободного паевого (o.mkt.lockp), а на
  //      него средства приходят трансляцией по заявлению 1110. Строка — для
  //      журнала прежних заказов.
  { operations::marketplace::LOCK_ORDER, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::MARKETPLACE_ORDER_LOCK,
    0, 0,
    "Резервирование паевого взноса под заказ" },

  // 12a². p.mkt.supply: Паевой резерв из свободного паевого «Стола заказов»
  //       (TRANSFER w.mkt.share → w.mkt.order, без Dr/Cr — оба на 80).
  //       stockorder целиком и доплата по факту на issueact2.
  { operations::marketplace::LOCK_FROM_SHARE, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SHARE_FUND, ledger2_wallets::MARKETPLACE_ORDER_LOCK,
    0, 0,
    "Резервирование паевого взноса под стоимость имущества заказа" },

  // 12b. p.mkt.supply: Возврат резерва (TRANSFER w.mkt.order → w.mkt.share,
  //      без Dr/Cr — оба на 80). cancelorder / declineorder / expireorder;
  //      на issueact2 — на разницу при actual < ordered.
  { operations::marketplace::UNLOCK_ORDER, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_ORDER_LOCK, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    0, 0,
    "Возврат резерва на свободный паевой «Стола заказов»" },

  // 12b². p.mkt.supply: Удержание 50% тела при отказе пайщика от получения после
  //       акцепта поставщиком (TRANSFER w.mkt.order → w.mkt.due, без Dr/Cr — оба
  //       на 80). Удержанное остаётся паевым до списания в членский взнос по
  //       условиям ЦПП (chargedue: o.mkt.charge + o.brn.common). Задача 99D-18.
  { operations::marketplace::REFUSAL_PENALTY, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_ORDER_LOCK, ledger2_wallets::MARKETPLACE_SECURE_DUE,
    0, 0,
    "Удержание части стоимости заказа при отказе пайщика от получения после акцепта поставщиком" },

  // 12c. p.mkt.supply: Приёмка имущества кооперативом по АПП приёмки
  //      (Dr 10 / Cr 76, ISSUE ∅ → w.mkt.topay по поставщику). Кооператив получил
  //      имущество и стал должен поставщику; источник средств выбирается на выдаче.
  { operations::marketplace::PURCHASE_FROM_SUPPLIER, processes::marketplace::SUPPLY, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE,
    ledger2_accounts::MATERIALS, ledger2_accounts::OTHER_SETTLEMENTS,
    "Приёмка имущества кооперативом по АПП приёмки" },

  // 12d. p.mkt.supply: Оплата поставщику с расчётного счёта
  //      (Dr 76 / Cr 51, BURN с w.mkt.topay). Гасит обязательство приёмки.
  { operations::marketplace::PAY_SUPPLIER, processes::marketplace::SUPPLY, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE, eosio::name{},
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Оплата поставщику с расчётного счёта по подтверждению кассира" },

  // 12d². p.mkt.supply: Зачёт удержанного гарантийного долга против суммы к
  //       оплате поставщику (BURN с w.mkt.topay, без проводки — обязательство и
  //       дебиторка на одном счёте 76). Парная к o.mkt.deduct в `payout`.
  { operations::marketplace::OFFSET_PAYABLE, processes::marketplace::SUPPLY, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE, eosio::name{},
    0, 0,
    "Зачёт удержанного долга поставщика против суммы к оплате" },

  // 12e. p.mkt.supply: Возврат паевого взноса имуществом по акту выдачи
  //      (BURN с w.mkt.order, Dr 80 / Cr 10 — резерв гасится, имущество выбывает
  //      со склада). Только закрывающая подпись председателя участка (issueact2).
  { operations::marketplace::CONSUME_BY_MEMBER, processes::marketplace::SUPPLY, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_ORDER_LOCK, eosio::name{},
    ledger2_accounts::SHARE_FUND, ledger2_accounts::MATERIALS,
    "Возврат паевого взноса имуществом по акту выдачи" },

  // 12f. p.mkt.return: Гарантийный возврат по решению совета
  //      (ISSUE ∅ → w.mkt.share, Dr 10 / Cr 80 — восстановление паевого на
  //      свободном паевом «Стола заказов» и возврат имущества на склад).
  //      Compensating forward к CONSUME_BY_MEMBER; ledger2::revert не используется.
  { operations::marketplace::RETURN_BY_MEMBER, processes::marketplace::RETURN, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    ledger2_accounts::MATERIALS, ledger2_accounts::SHARE_FUND,
    "Отмена сделки по гарантийному возврату с возвратом имущества на склад и восстановлением паевого взноса" },

  // 12g. p.mkt.wroff: Утилизация скоропорта со склада (NONE Dr 91 / Cr 10).
  //      По протоколу совета. Порча запаса — прочий расход, как уценка
  //      (решение владельца 10.09.2026); закрытие 91 — отдельное решение.
  { operations::marketplace::WRITE_OFF_PERISHABLE, processes::marketplace::WRITEOFF, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::OTHER_INCOME_EXPENSES, ledger2_accounts::MATERIALS,
    "Утилизация скоропорта" },

  // 12m. p.mkt.claim: Гарантийная претензия поставщику выставлена
  //      (ISSUE ∅ → w.mkt.claim, без проводки).
  { operations::marketplace::CLAIM_SUPPLIER, processes::marketplace::CLAIM, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::MARKETPLACE_CLAIM_PENDING,
    0, 0,
    "Предъявление поставщику гарантийной претензии после отмены сделки советом" },

  // 12n. p.mkt.claim: Поставщик признал претензию
  //      (TRANSFER w.mkt.claim → w.mkt.debt, Dr 76 / Cr 91 — TBD-Standardization).
  { operations::marketplace::ADMIT_CLAIM, processes::marketplace::CLAIM, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_CLAIM_PENDING, ledger2_wallets::MARKETPLACE_SUPPLIER_DEBT,
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::OTHER_INCOME_EXPENSES,
    "Признание поставщиком претензии и постановка долга к удержанию из выплат" },

  // 12p. p.mkt.supply: Удержание признанного гарантийного долга из выплаты
  //      поставщику (BURN с w.mkt.debt, без проводки — обе стороны на 76).
  { operations::marketplace::DEDUCT_DEBT, processes::marketplace::SUPPLY, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_SUPPLIER_DEBT, eosio::name{},
    0, 0,
    "Удержание гарантийного долга поставщика из выплаты" },

  // 12h. p.mkt.supply: Уценка при выдаче из остатка кооператива (NONE Dr 91 / Cr 10).
  { operations::marketplace::MARKDOWN_LOSS, processes::marketplace::SUPPLY, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::OTHER_INCOME_EXPENSES, ledger2_accounts::MATERIALS,
    "Уценка имущества при выдаче со склада кооператива" },

  // 12h. p.mkt.supply: Трансляция паевого взноса из ЦПП «Цифровой кошелёк» в
  //      ЦПП «Стол заказов» по заявлению 1110 (TRANSFER w.wal.share → w.mkt.share,
  //      без Dr/Cr — оба на 80). Сумма — недостающая в программе часть тела и
  //      обеспечительной части. Задача 99D-18.
  { operations::marketplace::TRANSLATE_SHARE, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    0, 0,
    "Трансляция паевого взноса из Цифрового кошелька в Стол заказов по заявлению" },

  // 12i. p.mkt.supply: Обеспечительная часть паевого взноса под заказ на
  //      кошелёк пайщика «под заказы» (TRANSFER w.mkt.share → w.mkt.secure,
  //      без Dr/Cr — оба на 80). До 05.11.2026 — в общий пул w.mkt.fee.
  { operations::marketplace::SECURE_PART_LOCK, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SHARE_FUND, ledger2_wallets::MARKETPLACE_SECURE_ORDER,
    0, 0,
    "Резервирование обеспечительной части паевого взноса под заказ" },

  // 12j. p.mkt.supply: Возврат неиспользованной обеспечительной части на
  //      свободный паевой (TRANSFER w.mkt.secure → w.mkt.share, без Dr/Cr — оба на 80).
  { operations::marketplace::SECURE_PART_REFUND, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_ORDER, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    0, 0,
    "Возврат обеспечительной части на свободный паевой «Стола заказов»" },

  // 12j². p.mkt.supply: Обеспечительная часть к списанию — факт выданного заказа
  //       (issueact2) и удержанная половина при отказе (TRANSFER w.mkt.secure →
  //       w.mkt.due, без Dr/Cr — оба на 80).
  { operations::marketplace::SECURE_TO_DUE, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_ORDER, ledger2_wallets::MARKETPLACE_SECURE_DUE,
    0, 0,
    "Перевод обеспечительной части паевого взноса по выданному заказу" },

  // 12j³. p.mkt.due: Списание обеспечительной части по итогу периода — первая
  //       нога chargeperiod (TRANSFER w.mkt.due → w.mkt.fee, Дт 80 / Кт 86).
  //       Единственная проводка списания (решение владельца 17.11.2026): пул
  //       w.mkt.fee — субсчёт 86, дальше доли участку, фондам, инициаторам и
  //       фонду социального обеспечения идут по кошелькам внутри 86 без проводок.
  //       Нитка — строка счётчика пайщика за период (задача 99D-33).
  { operations::marketplace::CHARGE_DUE, processes::marketplace::DUE, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_DUE, ledger2_wallets::MARKETPLACE_FEE_POOL,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::TARGET_RECEIPTS,
    "Списание обеспечительной части паевого взноса в членский взнос по условиям ЦПП" },

  // 12j⁴. p.mkt.return: Возврат обеспечительной части за возвращённое имущество
  //       (TRANSFER w.mkt.due → w.mkt.share, без Dr/Cr — оба на 80).
  { operations::marketplace::DUE_TO_SHARE, processes::marketplace::RETURN, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_DUE, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    0, 0,
    "Возврат обеспечительной части при гарантийном возврате имущества" },

  // 12j⁵. p.mkt.supply: Доля инициатора участка из экономии месяца — третья
  //       нога chargeperiod (TRANSFER w.mkt.fee → w.mkt.invest по инициатору,
  //       без Dr/Cr — паевой переходит между пайщиками внутри 80). Задача 99D-21.
  { operations::marketplace::INITIATOR_SHARE, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::MARKETPLACE_INITIATOR,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::SHARE_FUND,
    "Вознаграждение инициатора кооперативного участка из экономии месяца" },

  // 12j⁶. p.mkt.due: Возврат части обеспечительной части пайщику по итогу
  //       периода участка — остаток после частей участку, фондам и инициатору
  //       (TRANSFER w.mkt.due → w.mkt.share, без Dr/Cr — оба на 80). Задачи 99D-21, 99D-33.
  { operations::marketplace::RETURN_DUE, processes::marketplace::DUE, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_DUE, ledger2_wallets::MARKETPLACE_SHARE_FUND,
    0, 0,
    "Возврат части обеспечительной части паевого взноса по итогу месяца участка" },

  // 12j⁷–12j¹⁴. p.mkt.invest: инвестиционный этап участка (задача 99D-27).
  //   Паевой взнос инициатора на 80 операциями этапа не меняется: деньги
  //   переходят между кошельками внутри 80, имущество приходит Дт 10 / Кт 80,
  //   возмещение из экономии — членская часть Дт 80 / Кт 86 на кошелёк участка.
  { operations::marketplace::INVEST_MONEY, processes::marketplace::INVEST, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::MARKETPLACE_INITIATOR,
    0, 0,
    "Трансляция паевого взноса в договор участия в хозяйственной деятельности" },
  { operations::marketplace::INVEST_PROPERTY, processes::marketplace::INVEST, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::MARKETPLACE_INITIATOR,
    ledger2_accounts::MATERIALS, ledger2_accounts::SHARE_FUND,
    "Приём имущества паевым взносом в кооперативный участок" },
  { operations::marketplace::INVEST_POOL_FUND, processes::marketplace::INVEST, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::MARKETPLACE_INVEST_POOL,
    0, 0,
    "Выделение средств инициаторов под расход кооперативного участка" },
  { operations::marketplace::INVEST_POOL_UNFUND, processes::marketplace::INVEST, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, eosio::name{},
    0, 0,
    "Возврат невыделенных средств инициаторов из пула" },
  { operations::marketplace::INVEST_REPAY, processes::marketplace::DUE, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::MARKETPLACE_INVEST_REPAY,
    0, 0,
    "Возмещение паевых взносов инициаторов из экономии месяца участка" },
  { operations::marketplace::SOCIAL_FUND, processes::marketplace::DUE, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::FUND_SOCIAL_BRANCH,
    0, 0,
    "Отчисление в фонд социально-экономического взаимодействия и социального обеспечения из экономии месяца участка" },
  { operations::marketplace::INVEST_REPAY_SURPLUS, processes::marketplace::DUE, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INVEST_REPAY, ledger2_wallets::BRANCH_COMMON,
    0, 0,
    "Перевод переплаты возмещения паевых взносов на общий кошелёк участка" },
  // Погашение 26 (решение владельца 09.11.2026, бухгалтер подтвердила
  // 10.11.2026): членские взносы, ставшие возмещением, гасят расходы и помощь,
  // оплаченные деньгами инициаторов, — на долю денег в базе возврата. Имущество
  // остаётся на 10 и не гасится: по нему движение только по кошелькам.
  { operations::marketplace::INVEST_COST_COVER, processes::marketplace::DUE, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::GENERAL_EXPENSES,
    "Погашение расходов участка из средств инициаторов членскими взносами" },
  { operations::marketplace::INVEST_COST_UNCOVER, processes::marketplace::DUE, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::GENERAL_EXPENSES, ledger2_accounts::TARGET_RECEIPTS,
    "Сторно погашения расходов участка на переплату возмещения, переведённую участку" },
  { operations::marketplace::INVEST_BACK, processes::marketplace::INVEST_COMPENSATION, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INITIATOR, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Трансляция паевого взноса из договора участия в главный паевой кошелёк" },
  { operations::marketplace::INVEST_EXIT, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INITIATOR, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Перенос паевого взноса инициатора на главный паевой при выходе из кооператива" },

  // 12j¹⁵–12j²¹. Расходы и материальная помощь участка из пула средств
  //   инициаторов (задача 99D-28). Счёт расхода — INVEST_EXPENSE_ACCOUNT (26
  //   «Общехозяйственные расходы»; решение владельца 09.11.2026, бухгалтер
  //   подтвердила 10.11.2026). Транзита через фонд нет: средства инициаторов
  //   не фондовые. Гасит 26 возмещение денежных паевых взносов (o.mkt.repay).
  { operations::marketplace::INVEST_EXPENSE_ADVANCE, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::INVEST_EXPENSE_ACCOUNT, ledger2_accounts::BANK_ACCOUNT,
    "Выдача аванса под отчёт по расходу участка из средств инициаторов" },
  { operations::marketplace::INVEST_EXPENSE_DIRECT, processes::expense::PROPOSAL, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, eosio::name{},
    ledger2_accounts::INVEST_EXPENSE_ACCOUNT, ledger2_accounts::BANK_ACCOUNT,
    "Оплата расхода участка из средств инициаторов по реквизитам" },
  { operations::marketplace::INVEST_EXPENSE_REPORT, processes::expense::PROPOSAL, WalletOp::BURN,
    ledger2_wallets::ADVANCE_HOLD, eosio::name{},
    0, 0,
    "Закрытие подотчёта по расходу участка из средств инициаторов" },
  { operations::marketplace::INVEST_EXPENSE_RETURN, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::ADVANCE_HOLD, ledger2_wallets::MARKETPLACE_INVEST_POOL,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::INVEST_EXPENSE_ACCOUNT,
    "Возврат неиспользованного аванса в средства инициаторов участка" },
  { operations::marketplace::INVEST_EXPENSE_OVERSPEND, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::INVEST_EXPENSE_ACCOUNT, ledger2_accounts::BANK_ACCOUNT,
    "Доплата сверх аванса по расходу участка из средств инициаторов" },
  { operations::marketplace::INVEST_AID, processes::branch::AID, WalletOp::BURN,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, eosio::name{},
    ledger2_accounts::INVEST_EXPENSE_ACCOUNT, ledger2_accounts::BANK_ACCOUNT,
    "Выплата материальной помощи из средств инициаторов участка" },
  { operations::marketplace::INVEST_AID_TAX, processes::branch::AID, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_INVEST_POOL, ledger2_wallets::NDFL_WITHHELD,
    ledger2_accounts::INVEST_EXPENSE_ACCOUNT, ledger2_accounts::TAX_SETTLEMENTS,
    "Удержание налога из материальной помощи, выплаченной из средств инициаторов" },

  // 12l. Консолидация свободного паевого «Стола заказов» в общий паевой при
  //      выходе из кооператива (TRANSFER w.mkt.share → w.wal.share, без Dr/Cr —
  //      оба на 80); зовёт registrator. Действия пайщика в Столе заказов нет.
  { operations::marketplace::RECALL_SHARE, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SHARE_FUND, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Вывод свободного паевого «Стола заказов» в общий паевой" },

  // 12q. Остаток обеспечительной части к списанию при выходе пайщика из
  //      кооператива — в пул (TRANSFER w.mkt.due → w.mkt.fee, Дт 80 / Кт 86 —
  //      единственная проводка), далее o.brn.common в общий кошелёк участка
  //      по кошелькам внутри 86; зовёт registrator. Задача 99D-18.
  { operations::marketplace::EXIT_DUE_TO_POOL, processes::marketplace::SUPPLY, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_SECURE_DUE, ledger2_wallets::MARKETPLACE_FEE_POOL,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::TARGET_RECEIPTS,
    "Списание обеспечительной части в членский взнос при выходе пайщика из кооператива" },

  // 12e. p.edu.access: Конвертация паевого в членский взнос ЦПП «Образование»
  //      (TRANSFER w.wal.share → w.edu.member, Dr 80 / Cr 86). Зеркало 12a²
  //      (o.mkt.conv): членский взнос за доступ к курсу вносится только по
  //      Заявлению о конвертации, автоматического списания с паевого нет.
  { operations::edubridge::CONVERT_TO_EDU_MEMBER, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::EDU_MEMBER_FEE,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::TARGET_RECEIPTS,
    "Конвертация паевого в членский взнос по ЦПП «Образование»" },

  // 12e². p.edu.access: Списание членского взноса ученика в фонд программы при
  //      открытии и продлении подписки (TRANSFER w.edu.member → w.edu.fund,
  //      без Dr/Cr — оба на 86). Зеркало o.mkt.fee: собранные взносы переходят
  //      в распоряжение общества и оттуда идут на расходы программы и возвраты.
  { operations::edubridge::COLLECT_EDU_FEE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_MEMBER_FEE, ledger2_wallets::EDU_PROGRAM_FUND,
    0, 0,
    "Зачисление членского взноса за курс в фонд ЦПП «Образование»" },

  // 12e⁵. p.edu.access: Удержание взноса до конца гарантийного срока курса
  //      (TRANSFER w.edu.fund → w.edu.escrow, без Dr/Cr — оба на 86).
  { operations::edubridge::LOCK_FEE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_PROGRAM_FUND, ledger2_wallets::EDU_GUARANTEE_ESCROW,
    0, 0,
    "Удержание членского взноса до конца гарантийного срока по ЦПП «Образование»" },

  // 12e⁶. p.edu.access: Разблокировка удержанного взноса (TRANSFER
  //      w.edu.escrow → w.edu.fund, без Dr/Cr — оба на 86): срок истёк,
  //      подписка отменена либо закрыта.
  { operations::edubridge::UNLOCK_FEE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_GUARANTEE_ESCROW, ledger2_wallets::EDU_PROGRAM_FUND,
    0, 0,
    "Разблокировка членского взноса по ЦПП «Образование»" },

  // 12e³. p.edu.access: Выделение доли себестоимости взноса в резерв выплат
  //      преподавателям (TRANSFER w.edu.fund → w.edu.teach, без Dr/Cr — оба на
  //      86). Фонд после этого держит только свободные средства программы.
  { operations::edubridge::ALLOT_TEACHER_RESERVE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_PROGRAM_FUND, ledger2_wallets::EDU_TEACHER_RESERVE,
    0, 0,
    "Резервирование выплат преподавателям из членского взноса по ЦПП «Образование»" },

  // 12e⁴. p.edu.access: Высвобождение резерва обратно в фонд при отмене
  //      подписки (TRANSFER w.edu.teach → w.edu.fund, без Dr/Cr — оба на 86).
  { operations::edubridge::FREE_TEACHER_RESERVE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_TEACHER_RESERVE, ledger2_wallets::EDU_PROGRAM_FUND,
    0, 0,
    "Высвобождение резерва выплат преподавателям в фонд ЦПП «Образование»" },

  // 12e^a. p.edu.access: Возврат членского взноса ученику из фонда программы
  //      (TRANSFER w.edu.fund → w.edu.member, без Dr/Cr — оба на 86).
  //      Основания — Положение ЦПП «Образование»: отмена до активации курса,
  //      отмена по недобору, отказ в ходе подписки (половина остатка).
  { operations::edubridge::REFUND_FEE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_PROGRAM_FUND, ledger2_wallets::EDU_MEMBER_FEE,
    0, 0,
    "Возврат членского взноса по ЦПП «Образование»" },

  // 12e^b. p.edu.access: Перевод членского взноса программы обратно в паевой
  //      (TRANSFER w.edu.member → w.wal.share, Dr 86 / Cr 80). Инверсия
  //      o.edu.conv: отмена по недобору возвращает взнос на паевой сразу,
  //      остаток кошелька ЦПП — по заявлению ученика.
  { operations::edubridge::RETURN_TO_SHARE, processes::edubridge::ACCESS, WalletOp::TRANSFER,
    ledger2_wallets::EDU_MEMBER_FEE, ledger2_wallets::SHARE_FUND_PAY,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::SHARE_FUND,
    "Возврат членского взноса ЦПП «Образование» в паевой" },

  // 12e³. p.edu.spend: Выделение средств программы под расход
  //      (TRANSFER w.edu.fund → w.edu.expns, без Dr/Cr — внутри 86).
  //      Выполняется при создании служебной записки: сумма расхода уходит из
  //      фонда в пул и перестаёт быть свободной.
  { operations::edubridge::EXPENSE_FUND, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::EDU_PROGRAM_FUND, ledger2_wallets::EDU_EXPENSE_POOL,
    0, 0,
    "Выделение средств ЦПП «Образование» под расход" },

  // 12e⁴. p.edu.spend: Возврат неизрасходованного из пула расходов в фонд
  //      (TRANSFER w.edu.expns → w.edu.fund, без Dr/Cr — внутри 86).
  { operations::edubridge::EXPENSE_UNFUND, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::EDU_EXPENSE_POOL, ledger2_wallets::EDU_PROGRAM_FUND,
    0, 0,
    "Возврат неизрасходованных средств в фонд ЦПП «Образование»" },

  // 12e⁵-0. p.edu.spend: Направление расхода программы в фонд обеспечения
  //      хозяйственной деятельности (TRANSFER w.edu.expns → w.sov.expns, без
  //      Dr/Cr — внутри 86). Первая нога любой выплаты шасси: деньги выходят из
  //      кооператива только с кошелька фонда, и оборот фонда — расходы по факту
  //      (решение владельца 03.11.2026, задача 99D-25).
  { operations::edubridge::EXPENSE_TO_FUND, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::EDU_EXPENSE_POOL, ledger2_wallets::SOV_EXPENSES,
    0, 0,
    "Направление расхода ЦПП «Образование» в фонд обеспечения хозяйственной деятельности" },

  // 12e⁵-1. p.edu.spend: Возврат из фонда в пул расходов программы после
  //      возврата аванса (TRANSFER w.sov.expns → w.edu.expns, без Dr/Cr).
  { operations::edubridge::EXPENSE_FROM_FUND, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::EDU_EXPENSE_POOL,
    0, 0,
    "Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов ЦПП «Образование»" },

  // 12e⁵. p.edu.spend: Прямая оплата расхода программы по реквизитам
  //      (BURN с кошелька фонда w.sov.expns, Dr 86 / Cr 51). Роль `direct` в наборе шасси.
  { operations::edubridge::EXPENSE_SPEND, processes::edubridge::SPEND, WalletOp::BURN,
    ledger2_wallets::SOV_EXPENSES, eosio::name{},
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Прямая оплата расхода ЦПП «Образование» по реквизитам" },

  // 12e⁶. p.edu.spend: Выдача аванса под отчёт по расходу программы
  //      (TRANSFER с кошелька фонда w.sov.expns → w.exp.adv, Dr 86 / Cr 51). Роль `advance`.
  { operations::edubridge::EXPENSE_ADVANCE, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Выдача аванса под отчёт по расходу ЦПП «Образование»" },

  // 12e⁷. p.edu.spend: Закрытие подотчёта отчётом с чеками
  //      (BURN с w.exp.adv, без Dr/Cr — проводка сделана при выдаче аванса).
  { operations::edubridge::EXPENSE_REPORT, processes::edubridge::SPEND, WalletOp::BURN,
    ledger2_wallets::ADVANCE_HOLD, eosio::name{},
    0, 0,
    "Закрытие подотчёта по расходу ЦПП «Образование»" },

  // 12e⁸. p.edu.spend: Возврат неиспользованного аванса на кошелёк фонда
  //      (TRANSFER w.exp.adv → w.sov.expns, Dr 51 / Cr 86); следом o.edu.fmfund
  //      возвращает сумму в пул программы.
  { operations::edubridge::EXPENSE_RETURN, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::ADVANCE_HOLD, ledger2_wallets::SOV_EXPENSES,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::TARGET_RECEIPTS,
    "Возврат неиспользованного аванса по расходу ЦПП «Образование»" },

  // 12e⁹. p.edu.spend: Доплата сверх выданного аванса
  //      (TRANSFER с кошелька фонда w.sov.expns → w.exp.adv, Dr 86 / Cr 51); сразу за ней
  //      шасси закрывает подотчёт отчётом.
  { operations::edubridge::EXPENSE_OVERSPEND, processes::edubridge::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Доплата сверх аванса по расходу ЦПП «Образование»" },

  // 12f. p.edu.rid: Приём материалов занятия на ответственное хранение
  //      (ISSUE → w.edu.hold, Dr 08 / Cr 76). Преподаватель передал кооперативу
  //      материалы занятия и подписал акт хранения; весь гарантийный срок курса
  //      они числятся за ним. Эталон — o.cap.commit «Благороста» (актив на 08),
  //      с одним отличием: паевой фонд признаётся по истечении срока, поэтому
  //      кредит идёт на 76 — обязательство кооператива перед преподавателем.
  { operations::edubridge::HOLD_EDU_RID, processes::edubridge::RID, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::EDU_RID_HOLD,
    ledger2_accounts::NON_CURRENT_INVESTMENTS, ledger2_accounts::OTHER_SETTLEMENTS,
    "Приём материалов занятия на ответственное хранение по ЦПП «Образование»" },

  // 12f². p.edu.rid: Приём РИД преподавателя в состав нематериальных активов
  //      (без кошельков, Dr 04 / Cr 08). Зеркало o.cap.accept: гарантийный срок
  //      истёк, совет принял решение, акт подписан — хранение на 08 закрывается,
  //      результат встаёт на 04. Кошельки двигает вторая нога — o.edu.ridshr.
  { operations::edubridge::ACCEPT_EDU_RID, processes::edubridge::RID, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::INTANGIBLE_ASSETS, ledger2_accounts::NON_CURRENT_INVESTMENTS,
    "Приём результата интеллектуальной деятельности преподавателя в состав нематериальных активов" },

  // 12f³. p.edu.rid: Зачисление паевого взноса преподавателю по принятому РИД
  //      (TRANSFER w.edu.hold → w.edu.share, Dr 76 / Cr 80). Обязательство
  //      перед преподавателем гасится признанием паевого фонда; сумма ложится
  //      на паевой кошелёк программы — баланс договора участия в хозяйственной
  //      деятельности (п. 3.1.9 договора).
  { operations::edubridge::SETTLE_EDU_RID, processes::edubridge::RID, WalletOp::TRANSFER,
    ledger2_wallets::EDU_RID_HOLD, ledger2_wallets::EDU_SHARE_FUND,
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::SHARE_FUND,
    "Внесение преподавателем паевого взноса результатом интеллектуальной деятельности" },

  // 12f⁶. p.edu.rid: Трансляция паевого взноса преподавателя из ЦПП
  //      «Образование» в ЦПП «Цифровой Кошелёк» по его заявлению (TRANSFER
  //      w.edu.share → w.wal.share, без Dr/Cr — оба на 80). Зеркало o.cap.wthcap:
  //      преподаватель переводит весь остаток или его часть (п. 5.3.1 договора),
  //      возврат паевого взноса идёт уже с главного паевого кошелька штатным
  //      механизмом платформы (createwthd). При выходе из кооператива той же
  //      операцией остаток переносит registrator.
  { operations::edubridge::WITHDRAW_EDU_SHARE, processes::edubridge::RID, WalletOp::TRANSFER,
    ledger2_wallets::EDU_SHARE_FUND, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Трансляция паевого взноса из ЦПП «Образование» в ЦПП «Цифровой Кошелёк»" },

  // 12f⁵. p.edu.rid: Расчёт с преподавателем за счёт резерва при приёме его
  //      результата (BURN с w.edu.teach, без Dr/Cr): стоимость зачислена
  //      преподавателю паевым взносом, резерв под неё больше не нужен.
  { operations::edubridge::SETTLE_TEACHER_RESERVE, processes::edubridge::RID, WalletOp::BURN,
    ledger2_wallets::EDU_TEACHER_RESERVE, eosio::name{},
    0, 0,
    "Расчёт с преподавателем за счёт резерва ЦПП «Образование»" },

  // 12f⁴. p.edu.rid: Снятие материалов с ответственного хранения при рекламации
  //      и отказе совета (BURN с w.edu.hold, Dr 76 / Cr 08). Обязательство и
  //      актив закрываются встречно, материалы возвращаются преподавателю,
  //      паевой фонд остаётся нетронутым — сторно не требуется.
  { operations::edubridge::RELEASE_EDU_RID, processes::edubridge::RID, WalletOp::BURN,
    ledger2_wallets::EDU_RID_HOLD, eosio::name{},
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::NON_CURRENT_INVESTMENTS,
    "Снятие материалов занятия с ответственного хранения" },

  // 13a. p.brn.fees: Зачисление членского взноса в общий кошелёк КУ
  //      (TRANSFER w.mkt.fee → w.brn.common, без Dr/Cr — оба на 86; username =
  //      braname). Членским взносом обеспечительная часть становится раньше —
  //      проводкой Дт 80 / Кт 86 на списании (o.mkt.charge, o.mkt.exfee);
  //      решение владельца 17.11.2026. Задача 99D-18.
  { operations::branch::DISTRIBUTE_COMMON, processes::branch::FEES, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::BRANCH_COMMON,
    0, 0,
    "Зачисление членского взноса в общий кошелёк кооперативного участка" },

  // 13a¹. p.fnd.accum: Отчисления в фонды накопления из членского взноса участка
  //      (TRANSFER w.mkt.fee → кошелёк фонда, без Dr/Cr — оба на 86; проводку
  //      Дт 80 / Кт 86 делает списание o.mkt.charge) — по одной операции
  //      на каждый из трёх фондов: кошелёк и есть субсчёт фонда (решение
  //      владельца 03.11.2026, задача 99D-25). Вторая из трёх ног списания
  //      обеспечительной части (chargeperiod): участку (o.brn.common), в фонды,
  //      инициатору (o.mkt.initr). Делит сумму по процентам фондов контракт fund
  //      (fund::accrue инлайн); имя нитки — процесса источника. Задача 99D-19.
  { operations::fund::ACCRUE_INDIVISIBLE, processes::fund::ACCUM, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::FUND_INDIVISIBLE,
    0, 0,
    "Отчисление в неделимый фонд из членского взноса кооперативного участка" },
  { operations::fund::ACCRUE_RESERVE, processes::fund::ACCUM, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::FUND_RESERVE,
    0, 0,
    "Отчисление в резервный фонд из членского взноса кооперативного участка" },
  { operations::fund::ACCRUE_DEVELOPMENT, processes::fund::ACCUM, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::FUND_DEVELOPMENT,
    0, 0,
    "Отчисление в фонд развития кооперации из членского взноса кооперативного участка" },

  // 13a². p.brn.fees: Сторно зачисления — из общего кошелька КУ обратно в пул
  //      обеспечительной части (TRANSFER w.brn.common → w.mkt.fee, без Dr/Cr —
  //      оба на 86 с 17.11.2026;
  //      username = braname). Точная инверсия DISTRIBUTE_COMMON. С задачи 99D-18
  //      Стол заказов её не вызывает: гарантийный возврат идёт до списания.
  { operations::branch::RETURN_FEE_FROM_COMMON, processes::branch::FEES, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_COMMON, ledger2_wallets::MARKETPLACE_FEE_POOL,
    0, 0,
    "Возврат членского взноса из общего кошелька кооперативного участка" },

  // 13b-1. p.brn.fees: Изъятие из общего кошелька КУ на ручное распределение
  //      (TRANSFER w.brn.common → w.brn.pool, без Dr/Cr — внутри 86; username = braname).
  //      Первая нога двухходовки branch::distribute: walletop несёт один username,
  //      поэтому common(braname) → person(доверенный) идёт через COOPERATIVE-транзит.
  { operations::branch::RELEASE_FROM_COMMON, processes::branch::FEES, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_COMMON, ledger2_wallets::BRANCH_DISTRIBUTION_POOL,
    0, 0,
    "Изъятие из общего кошелька кооперативного участка на распределение" },

  // 13b-2. p.brn.fees: Распределение доверенному КУ по весам
  //      (TRANSFER w.brn.pool → w.brn.person, без Dr/Cr — внутри 86).
  //      Вторая нога двухходовки branch::distribute (ручная команда председателя,
  //      доля = вес/Σвесов; остаток округления не покидает общий кошелёк).
  { operations::branch::DISTRIBUTE_PERSONAL, processes::branch::FEES, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_DISTRIBUTION_POOL, ledger2_wallets::BRANCH_PERSONAL,
    0, 0,
    "Распределение членского взноса доверенному кооперативного участка" },

  // 13b-3. p.brn.spend: Выделение средств участка под расход
  //      (TRANSFER w.brn.common → w.brn.expns, без Dr/Cr — внутри 86;
  //      username = braname). Выполняется при создании служебной записки:
  //      сумма расхода уходит из общего кошелька в пул расходов участка и
  //      перестаёт быть доступной распределению.
  { operations::branch::EXPENSE_FUND, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_COMMON, ledger2_wallets::BRANCH_EXPENSE_POOL,
    0, 0,
    "Выделение средств кооперативного участка под расход" },

  // 13b-4. p.brn.spend: Возврат неизрасходованного из пула расходов участка
  //      (TRANSFER w.brn.expns → w.brn.common, без Dr/Cr — внутри 86;
  //      username = braname). Совет отклонил расход либо расход закрыт на
  //      сумму меньше запланированной.
  { operations::branch::EXPENSE_UNFUND, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_EXPENSE_POOL, ledger2_wallets::BRANCH_COMMON,
    0, 0,
    "Возврат неизрасходованных средств в общий кошелёк кооперативного участка" },

  // 13b-5-0. p.brn.spend: Направление расхода участка в фонд обеспечения
  //      хозяйственной деятельности (TRANSFER w.brn.expns → w.sov.expns, без
  //      Dr/Cr — внутри 86). Первая нога любой выплаты шасси: деньги выходят из
  //      кооператива только с кошелька фонда, оборот фонда — расходы по факту
  //      (решение владельца 03.11.2026, задача 99D-25).
  { operations::branch::EXPENSE_TO_FUND, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_EXPENSE_POOL, ledger2_wallets::SOV_EXPENSES,
    0, 0,
    "Направление расхода кооперативного участка в фонд обеспечения хозяйственной деятельности" },

  // 13b-5-1. p.brn.spend: Возврат из фонда в пул расходов участка после
  //      возврата аванса (TRANSFER w.sov.expns → w.brn.expns, без Dr/Cr).
  { operations::branch::EXPENSE_FROM_FUND, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::BRANCH_EXPENSE_POOL,
    0, 0,
    "Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов кооперативного участка" },

  // 13b-5. p.brn.spend: Прямая оплата расхода КУ по реквизитам получателя
  //      (BURN с кошелька фонда w.sov.expns, Dr 86 / Cr 51 — деньги списываются
  //      с расчётного счёта банковским переводом после подтверждения кассиром).
  //      Роль `direct` в наборе шасси расходов для КУ.
  { operations::branch::SPEND_COMMON, processes::branch::SPEND, WalletOp::BURN,
    ledger2_wallets::SOV_EXPENSES, eosio::name{},
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Прямая оплата расхода кооперативного участка по реквизитам" },

  // 13b-6. p.brn.spend: Выдача аванса под отчёт по расходу участка
  //      (TRANSFER с кошелька фонда w.sov.expns → w.exp.adv, Dr 86 / Cr 51 — деньги
  //      перечислены получателю с расчётного счёта; username = получатель аванса).
  //      Роль `advance` в наборе шасси расходов для КУ.
  { operations::branch::EXPENSE_ADVANCE, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Выдача аванса под отчёт по расходу кооперативного участка" },

  // 13b-7. p.brn.spend: Закрытие подотчёта отчётом с чеками
  //      (BURN с w.exp.adv, без Dr/Cr — проводка сделана при выдаче аванса).
  //      Роль `report` в наборе шасси расходов для КУ.
  { operations::branch::EXPENSE_REPORT, processes::branch::SPEND, WalletOp::BURN,
    ledger2_wallets::ADVANCE_HOLD, eosio::name{},
    0, 0,
    "Закрытие подотчёта по расходу кооперативного участка" },

  // 13b-8. p.brn.spend: Возврат неиспользованного аванса на кошелёк фонда
  //      (TRANSFER w.exp.adv → w.sov.expns, Dr 51 / Cr 86 — деньги вернулись
  //      на расчётный счёт); следом o.brn.fmfund возвращает сумму в пул участка.
  //      Роль `refund` в наборе шасси расходов для КУ.
  { operations::branch::EXPENSE_RETURN, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::ADVANCE_HOLD, ledger2_wallets::SOV_EXPENSES,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::TARGET_RECEIPTS,
    "Возврат неиспользованного аванса по расходу кооперативного участка" },

  // 13b-9. p.brn.spend: Доплата сверх выданного аванса
  //      (TRANSFER с кошелька фонда w.sov.expns → w.exp.adv, Dr 86 / Cr 51). Роль
  //      `overspend` в наборе шасси расходов для КУ; сразу за ней закрывается подотчёт.
  { operations::branch::EXPENSE_OVERSPEND, processes::branch::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Доплата сверх аванса по расходу кооперативного участка" },

  // 13c-0. p.brn.aid: Направление материальной помощи в фонд взаимного
  //      обеспечения (TRANSFER w.brn.person → w.fnd.mutual, без Dr/Cr — внутри
  //      86). Первая нога выплаты: сумма на руки выходит из кооператива только с
  //      кошелька фонда, оборот фонда — выплаченная помощь по факту (решение
  //      владельца 03.11.2026, задача 99D-25). Источник — кошелёк заявлений
  //      w.brn.aidreq: сумма заявления лежит на нём с подачи (08.11.2026).
  { operations::branch::AID_TO_FUND, processes::branch::AID, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_AID_REQUEST, ledger2_wallets::FUND_MUTUAL,
    0, 0,
    "Направление материальной помощи в фонд социально-экономического взаимодействия и социального обеспечения" },

  // 13a-bis. p.brn.aid: Заявление подано — сумма заявления переходит с
  //      персонального кошелька на кошелёк заявлений (без Dr/Cr — оба 86).
  //      Как резерв паевого под возврат (o.wal.wthreq): деньги двигаются
  //      между кошельками, блокировки нет (решение владельца 08.11.2026).
  { operations::branch::AID_REQUEST, processes::branch::AID, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_PERSONAL, ledger2_wallets::BRANCH_AID_REQUEST,
    0, 0,
    "Перевод суммы заявления на материальную помощь на кошелёк заявлений" },

  // 13a-ter. p.brn.aid: Отказ совета — сумма возвращается на персональный
  //      кошелёк (зеркало AID_REQUEST).
  { operations::branch::AID_RETURN, processes::branch::AID, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_AID_REQUEST, ledger2_wallets::BRANCH_PERSONAL,
    0, 0,
    "Возврат суммы заявления на материальную помощь после отказа совета" },

  // 13c. p.brn.aid: Материальная помощь доверенному КУ — сумма К ВЫПЛАТЕ
  //      (BURN с кошелька фонда w.fnd.mutual, Dr 86 / Cr 51 — деньги списываются
  //      с расчётного счёта банковским переводом получателю после подтверждения кассиром).
  //      С 2026-08-13 кооператив удерживает НДФЛ, поэтому суммой операции
  //      идёт не всё заявление, а остаток за вычетом налога; удержание
  //      проводится парной FINANCIAL_AID_TAX в той же транзакции и до ответа
  //      бухгалтера (задача BB1-3) идёт напрямую с кошелька получателя.
  { operations::branch::FINANCIAL_AID, processes::branch::AID, WalletOp::BURN,
    ledger2_wallets::FUND_MUTUAL, eosio::name{},
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Выплата материальной помощи доверенному кооперативного участка" },

  // 13c-bis. p.brn.aid: Удержание НДФЛ из материальной помощи
  //      (TRANSFER w.brn.aidreq → w.sov.ndfl, Dr 86 / Cr 68). Кооператив —
  //      налоговый агент: с персонального кошелька списывается вся сумма
  //      заявления (выплата + налог), но с расчётного счёта уходит только
  //      выплата — удержанное повисает долгом перед бюджетом на счёте 68.
  //      Операция остаётся за программой-источником: удерживает тот, кто
  //      выплачивает доход, а кошелёк-получатель общий для кооператива.
  { operations::branch::FINANCIAL_AID_TAX, processes::branch::AID, WalletOp::TRANSFER,
    ledger2_wallets::BRANCH_AID_REQUEST, ledger2_wallets::NDFL_WITHHELD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::TAX_SETTLEMENTS,
    "Удержание налога на доходы физических лиц из материальной помощи" },

  // 14. Конвертация в AXN: Dr 80 / Cr 86, TRANSFER SHARE_FUND_PAY → DELEGATE_FEES
  { operations::soviet::CONVERT_AXN, processes::soviet::AXN_CONVERT, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::DELEGATE_FEES,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::TARGET_RECEIPTS,
    "Трансляция паевого взноса из ЦПП «Цифровой Кошелёк» в членский взнос за пользование инфраструктурой" },

  // p.sov.tax: Перечисление удержанного НДФЛ в бюджет (BURN с w.sov.ndfl,
  //      Dr 68 / Cr 51). Единый налоговый платёж: бухгалтер отправляет
  //      накопленный остаток на оплату, кассир платит по реквизитам налоговой,
  //      обязательство закрывается. Операция кооперативная — гасит удержания
  //      всех программ разом.
  { operations::soviet::TAX_PAYMENT, processes::soviet::TAX, WalletOp::BURN,
    ledger2_wallets::NDFL_WITHHELD, eosio::name{},
    ledger2_accounts::TAX_SETTLEMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Перечисление удержанного налога на доходы физических лиц в бюджет" },

  // p.sov.spend: Расходы кооператива (не участка и не программы) — шасси расходов
  //      с пулом w.sov.budget и транзитом через фонд обеспечения хозяйственной
  //      деятельности w.sov.expns; проводки те же, что у расходов участка
  //      (Дт 86 / Кт 51). Задачи 99D-25, 99D-26.
  { operations::soviet::EXPENSE_TO_FUND, processes::soviet::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_BUDGET, ledger2_wallets::SOV_EXPENSES,
    0, 0,
    "Направление расхода кооператива в фонд обеспечения хозяйственной деятельности" },
  { operations::soviet::EXPENSE_FROM_FUND, processes::soviet::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::SOV_BUDGET,
    0, 0,
    "Возврат неиспользованного аванса из фонда обеспечения хозяйственной деятельности в пул расходов кооператива" },
  { operations::soviet::EXPENSE_SPEND, processes::soviet::SPEND, WalletOp::BURN,
    ledger2_wallets::SOV_EXPENSES, eosio::name{},
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Прямая оплата расхода кооператива по реквизитам" },
  { operations::soviet::EXPENSE_ADVANCE, processes::soviet::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Выдача аванса под отчёт по расходу кооператива" },
  { operations::soviet::EXPENSE_REPORT, processes::soviet::SPEND, WalletOp::BURN,
    ledger2_wallets::ADVANCE_HOLD, eosio::name{},
    0, 0,
    "Закрытие подотчёта по расходу кооператива" },
  { operations::soviet::EXPENSE_RETURN, processes::soviet::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::ADVANCE_HOLD, ledger2_wallets::SOV_EXPENSES,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::TARGET_RECEIPTS,
    "Возврат неиспользованного аванса по расходу кооператива" },
  { operations::soviet::EXPENSE_OVERSPEND, processes::soviet::SPEND, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::BANK_ACCOUNT,
    "Доплата сверх аванса по расходу кооператива" },

  // 15. Запрос на возврат паевого: TRANSFER SHARE_FUND_PAY → WITHDRAW_PENDING
  // (без Dr/Cr — оба кошелька на счёте 80; резерв средств на время рассмотрения).
  { operations::wallet::REQUEST_WITHDRAW, processes::wallet::WITHDRAW, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::WITHDRAW_PENDING,
    0, 0,
    "Резервирование паевого под запрос на возврат" },

  // 16. Отклонение запроса на возврат: TRANSFER WITHDRAW_PENDING → SHARE_FUND_PAY
  // (без Dr/Cr — зеркало REQUEST_WITHDRAW; возврат резерва пайщику).
  { operations::wallet::DECLINE_WITHDRAW, processes::wallet::WITHDRAW, WalletOp::TRANSFER,
    ledger2_wallets::WITHDRAW_PENDING, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Снятие резерва паевого после отклонения запроса на возврат" },

  // 17. Возврат из ЦПП «Благорост» в Цифровой Кошелёк: TRANSFER BLAGOROST_FUND → SHARE_FUND_PAY (без Dr/Cr — оба счёта 80, зеркало INVEST).
  { operations::capital::WITHDRAW_FROM_CAPITAL, processes::capital::WTHCAP, WalletOp::TRANSFER,
    ledger2_wallets::BLAGOROST_FUND, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Возврат паевого из ЦПП «Благорост» в Цифровой Кошелёк" },

  // 18. Конвертация сегмента (часть в ЦК): TRANSFER GENERATOR_FUND → SHARE_FUND_PAY, без Dr/Cr.
  // Финальная фаза процесса p.cap.rid (после signact2). Бухпроводка
  // Dr 04 / Cr 08 уже сделана в ACCEPT_RID на полный available_for_program
  // сегмента; здесь только перемещаем кошелёк. process_hash = result_hash.
  { operations::capital::CONVERT_TO_SHARE, processes::capital::RID, WalletOp::TRANSFER,
    ledger2_wallets::GENERATOR_FUND, ledger2_wallets::SHARE_FUND_PAY,
    0, 0,
    "Конвертация сегмента РИД в главный кошелёк" },

  // 19. Конвертация сегмента (часть в Благорост): TRANSFER GENERATOR_FUND → BLAGOROST_FUND, без Dr/Cr.
  // Финальная фаза процесса p.cap.rid (после signact2). Бухпроводка
  // Dr 04 / Cr 08 уже сделана в ACCEPT_RID; здесь только перенос кошелька
  // в программный фонд. process_hash = result_hash.
  { operations::capital::CONVERT_TO_BLAGO, processes::capital::RID, WalletOp::TRANSFER,
    ledger2_wallets::GENERATOR_FUND, ledger2_wallets::BLAGOROST_FUND,
    0, 0,
    "Конвертация сегмента РИД в ЦПП «Благорост»" },

  // 19a. Пополнение пула программных расходов: ISSUE PROGRAM_EXPENSE_POOL, без Dr/Cr.
  // Совет выделяет часть свободных инвестиций программы под целевые расходы:
  // деньги физически на 51 с момента взносов, здесь появляется кооперативный
  // резерв-кошелёк, из которого шасси expense оплачивает СЗ. Паевые L3-кошельки
  // пайщиков (w.cap.blago, счёт 80) не изменяются — права требования сохраняются.
  { operations::capital::PROGRAM_EXPENSE_TOPUP, processes::capital::PGEXP, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::PROGRAM_EXPENSE_POOL,
    0, 0,
    "Пополнение пула программных расходов ЦПП «Благорост»" },

  // 19b. Возврат неизрасходованных средств пула программных расходов в инвест-пул:
  // BURN PROGRAM_EXPENSE_POOL, без Dr/Cr. Инверсия o.cap.pgtop при закрытии СЗ с
  // возвратом остатка аванса / недорасходом или при отклонении СЗ советом.
  { operations::capital::PROGRAM_EXPENSE_RETURN, processes::capital::PGEXP, WalletOp::BURN,
    ledger2_wallets::PROGRAM_EXPENSE_POOL, eosio::name{},
    0, 0,
    "Возврат неизрасходованных средств пула программных расходов ЦПП «Благорост»" },

  // ----- Шасси расходов (o.exp.*) — вызываются из контракта expense -----
  //
  // Базовое состояние Благороста ДО расхода:
  //   - Деньги физически на 51 с момента o.wal.depcpl (Dr 51 / Cr 80).
  //   - 80 (паевой) наполнен; кошелёк w.cap.blago.
  //   - 08 пустой (`o.cap.invest` — TRANSFER без проводок).
  //
  // Принцип: расход не уменьшает паевой фонд (80). Меняется только форма актива
  // 51 → 08 (банк уходит, появляется WIP-проект).

  // 20. Выдача подотчётных из пула программных расходов: Dr 08 / Cr 51,
  // TRANSFER PROGRAM_EXPENSE_POOL → ADVANCE_HOLD.
  // Источник — КООПЕРАТИВНЫЙ пул расходов (пополняется o.cap.pgtop); личные
  // L3-кошельки пайщиков (w.cap.blago) при оплате СЗ не трогаются — их паевые
  // взносы в программе не уменьшаются. Деньги физически уходят пайщику (Cr 51),
  // стоимость капитализируется в WIP (Dr 08). ADVANCE_HOLD фиксирует
  // ответственность получателя аванса (USER_SHARED) до отчёта.
  { operations::expense::BLAGO_ADVANCE, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::PROGRAM_EXPENSE_POOL, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::NON_CURRENT_INVESTMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Выдача подотчётных из пула расходов ЦПП «Благорост»" },

  // 21. Прямая оплата из пула программных расходов (DIRECT): Dr 08 / Cr 51,
  // BURN PROGRAM_EXPENSE_POOL. Оплата организации по счёту; деньги уходят с 51,
  // стоимость капитализируется в 08. Кошелёк-резерв не задействован.
  { operations::expense::BLAGO_DIRECT, processes::expense::PROPOSAL, WalletOp::BURN,
    ledger2_wallets::PROGRAM_EXPENSE_POOL, eosio::name{},
    ledger2_accounts::NON_CURRENT_INVESTMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Прямая оплата из пула расходов ЦПП «Благорост»" },

  // 22. Закрытие подотчёта пайщика по отчёту: BURN ADVANCE_HOLD, БЕЗ бухпроводки.
  // Проводка Dr 08 / Cr 51 уже сделана на BLAGO_ADVANCE при выдаче. При отчёте только
  // снимается кошелёк-резерв пайщика — никакого canal 08/51 второй раз.
  { operations::expense::ADVANCE_REPORT, processes::expense::PROPOSAL, WalletOp::BURN,
    ledger2_wallets::ADVANCE_HOLD, eosio::name{},
    0, 0,
    "Закрытие подотчёта пайщика по отчёту" },

  // 23. Возврат неиспользованного подотчёта: Dr 51 / Cr 08,
  // TRANSFER ADVANCE_HOLD → PROGRAM_EXPENSE_POOL.
  // Зеркало BLAGO_ADVANCE: деньги возвращаются на 51, WIP-стоимость уменьшается,
  // остаток снова доступен пулу расходов.
  { operations::expense::ADVANCE_RETURN, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::ADVANCE_HOLD, ledger2_wallets::PROGRAM_EXPENSE_POOL,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::NON_CURRENT_INVESTMENTS,
    "Возврат неиспользованного подотчёта в пул расходов" },

  // 24. Доплата сверх подотчёта (перерасход): Dr 08 / Cr 51,
  // TRANSFER PROGRAM_EXPENSE_POOL → ADVANCE_HOLD.
  // Зеркало BLAGO_ADVANCE на сумму перерасхода. Контракт expense сразу за OVERSPEND
  // вызывает ADVANCE_REPORT — две последовательные записи в одной транзакции `expense::overspendexp`.
  { operations::expense::OVERSPEND, processes::expense::PROPOSAL, WalletOp::TRANSFER,
    ledger2_wallets::PROGRAM_EXPENSE_POOL, ledger2_wallets::ADVANCE_HOLD,
    ledger2_accounts::NON_CURRENT_INVESTMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Доплата сверх подотчёта при перерасходе" },

  // 25. Биллинг — пополнение биллинг-кошелька: Dr 80 / Cr 86, TRANSFER SHARE_FUND_PAY → BILLING_FUND_PAY.
  // Зеркало o.sov.axncnv (трансляция паевого в членский), но назначение —
  // персональный USER_SHARED биллинг-кошелёк пайщика, а не кооперативный пул
  // делегатских взносов. После конвертации средства невозвратны (членские),
  // лежат на личном разрезе пайщика до списания за подписки (o.bil.pay). (Epic 12)
  { operations::billing::CONVERT, processes::billing::CONVERT, WalletOp::TRANSFER,
    ledger2_wallets::SHARE_FUND_PAY, ledger2_wallets::BILLING_FUND_PAY,
    ledger2_accounts::SHARE_FUND, ledger2_accounts::TARGET_RECEIPTS,
    "Трансляция паевого взноса в членский на биллинг-кошелёк пайщика" },

  // 26. Биллинг — оплата подписки: TRANSFER BILLING_FUND_PAY → INFRA_FEES, без Dr/Cr.
  // Оба кошелька — аналитические разрезы счёта 86 (целевое финансирование):
  // перенос «членский взнос пайщика, зарезервированный под подписки» →
  // «членские взносы за инфраструктуру платформы». Бухпроводка не требуется
  // (реклассификация внутри 86), по аналогии с o.cap.invest/o.wal.wthreq. (Epic 12)
  { operations::billing::PAY, processes::billing::PAY, WalletOp::TRANSFER,
    ledger2_wallets::BILLING_FUND_PAY, ledger2_wallets::INFRA_FEES,
    0, 0,
    "Оплата подписки за инфраструктуру членскими взносами пайщика" },

  // 27. Биллинг — конвертация членского взноса в AXON (Epic 13 v5.1).
  // TRANSFER BILLING_FUND_PAY (USER_SHARED, разрез по кооперативу-пайщику) →
  // BILLING_AXON_USED (COOPERATIVE, нерасходуемый учётный кошелёк счёта 86).
  // Реальный токен AXON эмитируется eosio::injection из фонда eosio.saving
  // отдельным inline-action'ом billing::converttoaxn (L1 eosio.token-уровень).
  // Без бухпроводки — реклассификация внутри 86, при этом сумма кошельков
  // счёта 86 остаётся равной сальдо счёта.
  { operations::billing::CONVERT_TO_AXON, processes::billing::PAY, WalletOp::TRANSFER,
    ledger2_wallets::BILLING_FUND_PAY, ledger2_wallets::BILLING_AXON_USED,
    0, 0,
    "Конвертация членского взноса в AXON для оплаты инфраструктуры" },

  // ----- Федерация v4.0 (o.ico.*) — клиринг и взаимозачёт по рёбрам (99D-3) -----

  // Финансирование w.wal.share партнёра в пределах открытого лимита ребра: Dr 76 / Cr 80.
  { operations::intercoop::FUND_CLEARING, processes::intercoop::CLEARING, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::SHARE_FUND_PAY,
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::SHARE_FUND,
    "Финансирование паевого кошелька кооператива-партнёра в пределах клирингового лимита" },

  // Парная нога к o.ico.fund: постановка обязательства партнёра на w.ico.clear (счёт 76, BLOCKER выхода).
  { operations::intercoop::TRACK_DEBT, processes::intercoop::CLEARING, WalletOp::ISSUE,
    eosio::name{}, ledger2_wallets::INTERCOOP_CLEARING,
    0, 0,
    "Учёт клирингового обязательства кооператива-партнёра по федеративному ребру" },

  // Двусторонний зачёт встречных обязательств по Акту сверки: сворачивает w.ico.clear без новой проводки на 76.
  { operations::intercoop::OFFSET, processes::intercoop::CLEARING, WalletOp::BURN,
    ledger2_wallets::INTERCOOP_CLEARING, eosio::name{},
    0, 0,
    "Зачёт встречных обязательств по федеративному акту сверки" },

  // Погашение клирингового сальдо банковским поступлением от партнёра: Dr 51 / Cr 76 + сжигание w.ico.clear.
  { operations::intercoop::SETTLE, processes::intercoop::CLEARING, WalletOp::BURN,
    ledger2_wallets::INTERCOOP_CLEARING, eosio::name{},
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::OTHER_SETTLEMENTS,
    "Погашение клирингового сальдо поступлением на расчётный счёт" },

  // Погашение исходящего клирингового сальдо банковским переводом партнёру: Dr 76 / Cr 51.
  { operations::intercoop::SETTLE_PAY, processes::intercoop::CLEARING, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::OTHER_SETTLEMENTS, ledger2_accounts::BANK_ACCOUNT,
    "Погашение исходящего клирингового сальдо банковским платежом" },

  // Погашение входящего клирингового сальдо банковским поступлением сверх остатка w.ico.clear: Dr 51 / Cr 76.
  { operations::intercoop::SETTLE_RECV, processes::intercoop::CLEARING, WalletOp::NONE,
    eosio::name{}, eosio::name{},
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::OTHER_SETTLEMENTS,
    "Погашение входящего клирингового сальдо банковским поступлением" },


  // ----- Миграционные (o.mig.*) — вызываются только из migrate.cpp -----

  // 15. Миграция: минимальный паевой: Dr 51 / Cr 80, ISSUE MIN_SHARE_FUND
  { operations::migration::MIN_SHARE, processes::migration::TRANSIT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::MIN_SHARE_FUND,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::SHARE_FUND,
    "Перенос минимальных паевых взносов из прежнего учёта" },

  // 16. Миграция: остаток паевых деньгами: Dr 51 / Cr 80, ISSUE SHARE_FUND_PAY
  { operations::migration::SHARE, processes::migration::TRANSIT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::SHARE_FUND_PAY,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::SHARE_FUND,
    "Перенос остатка паевых взносов деньгами из прежнего учёта" },

  // 17. Миграция: вступительные: Dr 51 / Cr 86, ISSUE ENTRANCE_FEES
  { operations::migration::ENTRY, processes::migration::TRANSIT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::ENTRANCE_FEES,
    ledger2_accounts::BANK_ACCOUNT, ledger2_accounts::TARGET_RECEIPTS,
    "Перенос вступительных взносов из прежнего учёта" },

  // 18. Миграция: открытые обязательства перед поставщиками на кошелёк к оплате
  //     (ISSUE w.mkt.topay, без Dr/Cr — Кт 76 уже проведён приёмкой). Разовый
  //     перенос из marketplace::migrate (задача 99D-16).
  { operations::migration::SUPPLIER_PAYABLE, processes::migration::TRANSIT, WalletOp::ISSUE, eosio::name{}, ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE,
    0, 0,
    "Перенос открытых обязательств перед поставщиками на кошелёк к оплате" },

  // 18b. Миграция: обеспечительная часть невыданных заказов — из общего пула на
  //      кошелёк пайщика «под заказы» (TRANSFER w.mkt.fee → w.mkt.secure, без
  //      Dr/Cr — оба на 80). Разовый перенос из marketplace::migrate (решение
  //      владельца 05.11.2026: средства заказа видны пайщику на всём пути).
  { operations::migration::SECURE_ORDER, processes::migration::TRANSIT, WalletOp::TRANSFER,
    ledger2_wallets::MARKETPLACE_FEE_POOL, ledger2_wallets::MARKETPLACE_SECURE_ORDER,
    ledger2_accounts::TARGET_RECEIPTS, ledger2_accounts::SHARE_FUND,
    "Перенос обеспечительной части невыданных заказов на кошелёк пайщика" },

  // 19. Миграция: хозяйственные расходы, произведённые до цифрового учёта, —
  //     перевод с кошелька фонда обеспечения хозяйственной деятельности на
  //     нерасходуемый учётный кошелёк (TRANSFER w.sov.expns → w.sov.expusd,
  //     без Dr/Cr — оба на 86). Деньги потрачены вне цифры, счета миграции
  //     10.05.2026 сведены с бухгалтером — проводки нет, но сумма остаётся
  //     видна в разбивке счёта 86. Разовая, из ledger2::migrate (задача 99D-26).
  { operations::migration::SPENT, processes::migration::TRANSIT, WalletOp::TRANSFER,
    ledger2_wallets::SOV_EXPENSES, ledger2_wallets::SOV_EXPENSES_USED,
    0, 0,
    "Хозяйственные расходы, произведённые до цифрового учёта" },
};

static constexpr size_t OPERATION_REGISTRY_SIZE = sizeof(OPERATION_REGISTRY) / sizeof(OPERATION_REGISTRY[0]);

// =====================================================================
// Compile-time валидация реестра.
// =====================================================================
//
// Правила (ADR-003):
//  1. `code` уникален. `process_type` может повторяться.
//  2. `(debit_account_id == 0) ⇔ (credit_account_id == 0)` — без частичных проводок.
//  3. Для записей с проводками (оба ≠ 0): `debit_account_id` ≠ `credit_account_id`,
//     оба существуют в `LEDGER2_ACCOUNT_MAP`.
//  4. Для TRANSFER: `wallet_from` ≠ `wallet_to`, оба ≠ 0.
//  5. Для ISSUE: `wallet_from` == 0 и `wallet_to` ≠ 0.
//  6. Для BURN: `wallet_from` ≠ 0, `wallet_to` == 0.
//  7. Все id кошельков из записей существуют в `LEDGER2_WALLET_REGISTRY`.
namespace ledger2_registry_detail {
  constexpr bool operation_codes_unique() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      for (size_t j = i + 1; j < OPERATION_REGISTRY_SIZE; ++j) {
        if (OPERATION_REGISTRY[i].code == OPERATION_REGISTRY[j].code) return false;
      }
    }
    return true;
  }

  // Правило 2: без частичных проводок. Либо оба == 0 (без бухпроводки), либо оба ≠ 0.
  constexpr bool zero_accounts_iff_both() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      const bool dr_zero = (e.debit_account_id  == 0);
      const bool cr_zero = (e.credit_account_id == 0);
      if (dr_zero != cr_zero) return false;
    }
    return true;
  }

  // Правило 3: при наличии проводки — debit ≠ credit.
  constexpr bool dr_ne_cr_when_posting() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.debit_account_id == 0 && e.credit_account_id == 0) continue; // без проводок
      if (e.debit_account_id == e.credit_account_id) return false;
    }
    return true;
  }

  // Правило 4: TRANSFER — wallet_from ≠ wallet_to, оба ≠ 0.
  constexpr bool transfer_wallet_from_ne_to() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.wallet_op != WalletOp::TRANSFER) continue;
      if (e.wallet_from == e.wallet_to) return false;
      if (e.wallet_from.value == 0 || e.wallet_to.value == 0) return false;
    }
    return true;
  }

  // Правило 6: BURN — wallet_from required, wallet_to == 0 (ADR-003).
  constexpr bool burn_pattern_correct() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.wallet_op != WalletOp::BURN) continue;
      if (e.wallet_from.value == 0) return false;
      if (e.wallet_to.value != 0)   return false;
    }
    return true;
  }

  // Правило 8: NONE — оба wallet пустые, обе проводки обязательны (Dr ≠ 0, Cr ≠ 0).
  // Семантика: только бухпроводка, кошельковое движение отсутствует.
  constexpr bool none_pattern_correct() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.wallet_op != WalletOp::NONE) continue;
      if (e.wallet_from.value != 0) return false;
      if (e.wallet_to.value   != 0) return false;
      if (e.debit_account_id  == 0) return false;
      if (e.credit_account_id == 0) return false;
    }
    return true;
  }

  // Правило 3: оба account_id (если ≠ 0) существуют в LEDGER2_ACCOUNT_MAP.
  constexpr bool accounts_exist_in_map() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.debit_account_id == 0 && e.credit_account_id == 0) continue; // без проводок
      if (ledger2_find_account_meta(e.debit_account_id) == nullptr) return false;
      if (ledger2_find_account_meta(e.credit_account_id) == nullptr) return false;
    }
    return true;
  }

  // Правило 7: все ссылки на кошельки существуют в реестре.
  constexpr bool wallets_exist_in_registry() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (e.wallet_from.value != 0 && !ledger2_is_known_wallet(e.wallet_from)) return false;
      if (e.wallet_to.value   != 0 && !ledger2_is_known_wallet(e.wallet_to))   return false;
    }
    return true;
  }
}

static_assert(ledger2_registry_detail::operation_codes_unique(),
              "OPERATION_REGISTRY: duplicate operation_code detected");
static_assert(ledger2_registry_detail::zero_accounts_iff_both(),
              "OPERATION_REGISTRY: смешанная пара debit/credit account_id (один == 0, второй ≠ 0)");
static_assert(ledger2_registry_detail::dr_ne_cr_when_posting(),
              "OPERATION_REGISTRY: debit_account_id == credit_account_id (self-posting) при наличии проводки");
static_assert(ledger2_registry_detail::transfer_wallet_from_ne_to(),
              "OPERATION_REGISTRY: TRANSFER с wallet_from == wallet_to или одним из них == 0");
static_assert(ledger2_registry_detail::burn_pattern_correct(),
              "OPERATION_REGISTRY: BURN требует wallet_from ≠ 0 и wallet_to == 0");
static_assert(ledger2_registry_detail::none_pattern_correct(),
              "OPERATION_REGISTRY: NONE требует wallet_from == 0, wallet_to == 0 и обе проводки заполненными");
static_assert(ledger2_registry_detail::accounts_exist_in_map(),
              "OPERATION_REGISTRY: ссылка на account id вне LEDGER2_ACCOUNT_MAP");
static_assert(ledger2_registry_detail::wallets_exist_in_registry(),
              "OPERATION_REGISTRY: ссылка на wallet id вне LEDGER2_WALLET_REGISTRY");

// ── Кошелёк = субсчёт (задача 99D-25, решение владельца 03.11.2026) ─────────
//
// У каждого кошелька реестра указан счёт (`Ledger2WalletMeta::account`). Операция
// с проводкой двигает кошелёк только по его счёту: у пассивного счёта кошелёк-
// получатель стоит в кредите, кошелёк-источник — в дебете; у активного —
// наоборот; активно-пассивный счёт допускает обе стороны. Перевод без проводки
// допустим только между кошельками одного счёта: смена счёта — всегда проводка.
// Кошельки без счёта (account == 0) — учётные, их проводки идут по другим
// счетам, проверка их не касается.
//
// Исключения перечислены явно с причиной; новые не добавлять — чинить операцию.
namespace ledger2_wallet_account_detail {
  // o.cap.repay: возврат беспроцентного займа паевым взносом по акту-2 — заём (58)
  // гасится, паевой фонд (80) уменьшается, а деньги возвращаются на кошелёк паевого:
  // проводка исторически записана со стороны займа. o.cap.cnvshr / o.cap.cnvbl:
  // сегмент «Генератора» (кошелёк на 76) конвертируется в паевой (80) без проводки —
  // проводка Дт 76 / Кт 80 уже сделана при приёме результата (o.cap.setrid).
  constexpr eosio::name EXEMPT[] = {
    operations::capital::REPAY,
    operations::capital::CONVERT_TO_SHARE,
    operations::capital::CONVERT_TO_BLAGO,
  };
  constexpr bool is_exempt(eosio::name code) {
    for (const auto& c : EXEMPT) if (c == code) return true;
    return false;
  }
  // Сторона операции согласна со счётом кошелька.
  constexpr bool side_matches(eosio::name wallet, bool is_to, uint64_t dr, uint64_t cr) {
    const auto* meta = ledger2_find_wallet_meta(wallet);
    if (meta == nullptr || meta->account == 0) return true;
    const AccountType type = ledger2_get_account_type_by_id(meta->account);
    if (type == AccountType::ACTIVE_PASSIVE) return meta->account == dr || meta->account == cr;
    const uint64_t expected = (type == AccountType::PASSIVE) == is_to ? cr : dr;
    return meta->account == expected;
  }
  constexpr bool wallets_match_accounts() {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      const auto& e = OPERATION_REGISTRY[i];
      if (is_exempt(e.code)) continue;
      const bool posted = e.debit_account_id != 0;
      if (!posted) {
        // Без проводки: перевод не меняет счёт.
        if (e.wallet_op != WalletOp::TRANSFER) continue;
        const uint64_t from = ledger2_get_wallet_account(e.wallet_from);
        const uint64_t to   = ledger2_get_wallet_account(e.wallet_to);
        if (from != 0 && to != 0 && from != to) return false;
        continue;
      }
      if (e.wallet_from.value != 0 && !side_matches(e.wallet_from, false, e.debit_account_id, e.credit_account_id)) return false;
      if (e.wallet_to.value   != 0 && !side_matches(e.wallet_to,   true,  e.debit_account_id, e.credit_account_id)) return false;
    }
    return true;
  }
  // Каждый счёт кошелька существует в плане счетов.
  constexpr bool wallet_accounts_exist() {
    for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
      const uint64_t a = LEDGER2_WALLET_REGISTRY[i].account;
      if (a != 0 && ledger2_find_account_meta(a) == nullptr) return false;
    }
    return true;
  }
}

static_assert(ledger2_wallet_account_detail::wallet_accounts_exist(),
              "LEDGER2_WALLET_REGISTRY: счёт кошелька отсутствует в LEDGER2_ACCOUNT_MAP");
static_assert(ledger2_wallet_account_detail::wallets_match_accounts(),
              "OPERATION_REGISTRY: операция двигает кошелёк по чужому счёту — кошелёк есть субсчёт своего счёта (99D-25)");

/**
 * @brief Линейный поиск записи реестра по operation_code.
 */
inline const OperationRegistryEntry* find_operation(eosio::name operation_code) {
  for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
    if (OPERATION_REGISTRY[i].code == operation_code) {
      return &OPERATION_REGISTRY[i];
    }
  }
  return nullptr;
}

// =====================================================================
// Adjustment-операции (ручные корректировки) — отдельный мини-реестр.
// =====================================================================
//
// Зачем отдельно: у adjustment-операций wallet_from/wallet_to и
// debit/credit_account_id заполняются ДИНАМИЧЕСКИ при каждом вызове
// (определяются параметрами walmove/revert, не справочником). В
// OPERATION_REGISTRY их положить нельзя — сломаются static_assert
// (transfer_wallet_from_ne_to, zero_accounts_iff_both, dr_ne_cr_when_posting и пр.).
//
// Здесь — только code + process_type + human_name для UI/audit
// (cooptypes mirror живёт в src/ledger2/operations.ts → addAdjustment).
struct OperationAdjustmentEntry {
  eosio::name      code;
  eosio::name      process_type;
  std::string_view human_name;
};

inline constexpr std::array<OperationAdjustmentEntry, 2> OPERATION_ADJUSTMENT_REGISTRY = {{
  { operations::adjustment::WALMOVE,  processes::adjustment::CORRECTION, "Перевод между кошельками" },
  { operations::adjustment::REVERSAL, processes::adjustment::CORRECTION, "Откат операции" },
}};

inline constexpr const OperationAdjustmentEntry* find_adjustment(eosio::name operation_code) {
  for (size_t i = 0; i < OPERATION_ADJUSTMENT_REGISTRY.size(); ++i) {
    if (OPERATION_ADJUSTMENT_REGISTRY[i].code == operation_code) {
      return &OPERATION_ADJUSTMENT_REGISTRY[i];
    }
  }
  return nullptr;
}

// =====================================================================
// Наборы операций шасси расходов — фабричная настройка контракта expense.
// =====================================================================
//
// Контракт `expense` агностичен к программе-источнику: кошелёк-пул приходит в
// `createexp` параметром `source_wallet`, а ledger2-коды всех пяти операций
// жизненного цикла (аванс / прямая оплата / отчёт / возврат / перерасход)
// выводятся из этого кошелька через таблицу ниже — в коде expense нет ни
// одного захардкоженного operation_code.
//
// Подключение шасси к новому пулу (например, кошельку членских взносов
// кооперативного участка) = добавить 5 операций в OPERATION_REGISTRY и одну
// строку здесь. Контракт expense при этом не меняется.
struct ExpenseOperationSet {
  eosio::name source_wallet;  ///< пул-источник средств (COOPERATIVE-кошелёк)
  eosio::name advance;        ///< выдача аванса под отчёт (TRANSFER кошелёк выплаты → подотчёт)
  eosio::name direct;         ///< прямая оплата организации по счёту (BURN с кошелька выплаты)
  eosio::name report;         ///< закрытие подотчёта по отчёту (BURN подотчёта)
  eosio::name refund;         ///< возврат неиспользованного аванса (TRANSFER подотчёт → кошелёк выплаты)
  eosio::name overspend;      ///< доплата при перерасходе (TRANSFER кошелёк выплаты → подотчёт)
  // Транзит через фонд (задача 99D-25): деньги выходят из кооператива только с
  // кошелька фонда. Пустое `fund_wallet` — выплата идёт прямо с пула (расходы
  // «Благороста» на счёте 08 — до ответа бухгалтера, задача BB1-2); `fund_wallet`,
  // равный пулу, — пул и есть фонд, транзита нет (сейчас таких наборов нет: с
  // 99D-26 у расходов кооператива свой пул w.sov.budget).
  eosio::name fund_wallet;    ///< кошелёк фонда, с которого идёт выплата (счёт 86); пусто — выплата с пула
  eosio::name to_fund;        ///< перевод пул → фонд перед выплатой (TRANSFER без проводки); пусто, если транзита нет
  eosio::name from_fund;      ///< перевод фонд → пул после возврата аванса (TRANSFER без проводки); пусто, если транзита нет

  /// Кошелёк, с которого фактически списывается выплата и на который возвращается аванс.
  constexpr eosio::name pay_wallet() const { return fund_wallet.value != 0 ? fund_wallet : source_wallet; }
  /// Нужен ли транзит пул → фонд (фонд задан и отличается от пула).
  constexpr bool has_transit() const { return fund_wallet.value != 0 && fund_wallet != source_wallet; }
};

static constexpr ExpenseOperationSet EXPENSE_OPERATION_SETS[] = {
  // Пул программных расходов ЦПП «Благорост» — source_wallet заполняет
  // capital::createpgexp при создании СЗ через inline expense::createexp.
  { ledger2_wallets::PROGRAM_EXPENSE_POOL,
    operations::expense::BLAGO_ADVANCE,
    operations::expense::BLAGO_DIRECT,
    operations::expense::ADVANCE_REPORT,
    operations::expense::ADVANCE_RETURN,
    operations::expense::OVERSPEND,
    eosio::name{}, eosio::name{}, eosio::name{} },

  // Пул расходов кооперативного участка — source_wallet заполняет служебная
  // записка расхода КУ. Пул наполняется из общего кошелька участка
  // (o.brn.expfnd) при создании записки; неизрасходованное возвращается туда
  // же (o.brn.expunf). Проводки идут по целевому финансированию участка
  // (Дт 86 / Кт 51), а не по счёту 08, как в «Благоросте».
  // Пул расходов ЦПП «Образование» — source_wallet заполняет
  // edubridge::createexp при создании служебной записки на расход программы.
  // Пул наполняется из фонда программы (o.edu.expfnd); неизрасходованное
  // возвращается туда же (o.edu.expunf). Проводки — по целевому
  // финансированию программы (Дт 86 / Кт 51), как у кооперативного участка.
  { ledger2_wallets::EDU_EXPENSE_POOL,
    operations::edubridge::EXPENSE_ADVANCE,
    operations::edubridge::EXPENSE_SPEND,
    operations::edubridge::EXPENSE_REPORT,
    operations::edubridge::EXPENSE_RETURN,
    operations::edubridge::EXPENSE_OVERSPEND,
    ledger2_wallets::SOV_EXPENSES,
    operations::edubridge::EXPENSE_TO_FUND,
    operations::edubridge::EXPENSE_FROM_FUND },

  // Пул средств инициаторов участка Стола заказов (задача 99D-28): источник
  // служебной записки участка, когда общего кошелька участка не хватает.
  // Средства выделяет marketplace::fundipool при создании записки; проводки —
  // по счёту 26 «Общехозяйственные расходы», без транзита через фонд.
  { ledger2_wallets::MARKETPLACE_INVEST_POOL,
    operations::marketplace::INVEST_EXPENSE_ADVANCE,
    operations::marketplace::INVEST_EXPENSE_DIRECT,
    operations::marketplace::INVEST_EXPENSE_REPORT,
    operations::marketplace::INVEST_EXPENSE_RETURN,
    operations::marketplace::INVEST_EXPENSE_OVERSPEND,
    eosio::name{}, eosio::name{}, eosio::name{} },

  { ledger2_wallets::BRANCH_EXPENSE_POOL,
    operations::branch::EXPENSE_ADVANCE,
    operations::branch::SPEND_COMMON,
    operations::branch::EXPENSE_REPORT,
    operations::branch::EXPENSE_RETURN,
    operations::branch::EXPENSE_OVERSPEND,
    ledger2_wallets::SOV_EXPENSES,
    operations::branch::EXPENSE_TO_FUND,
    operations::branch::EXPENSE_FROM_FUND },
  // Расходы кооператива — пул w.sov.budget, выплата транзитом через фонд
  // w.sov.expns, как у участков (задача 99D-26). Служебную записку заводит
  // председатель совета общей мутацией шасси с этим кошельком-источником.
  { ledger2_wallets::SOV_BUDGET,
    operations::soviet::EXPENSE_ADVANCE,
    operations::soviet::EXPENSE_SPEND,
    operations::soviet::EXPENSE_REPORT,
    operations::soviet::EXPENSE_RETURN,
    operations::soviet::EXPENSE_OVERSPEND,
    ledger2_wallets::SOV_EXPENSES,
    operations::soviet::EXPENSE_TO_FUND,
    operations::soviet::EXPENSE_FROM_FUND },
};

static constexpr size_t EXPENSE_OPERATION_SETS_SIZE =
  sizeof(EXPENSE_OPERATION_SETS) / sizeof(EXPENSE_OPERATION_SETS[0]);

// Compile-time валидация наборов: каждый код существует в OPERATION_REGISTRY,
// тип wallet-операции и привязка кошельков соответствуют роли кода в наборе.
namespace ledger2_expense_sets_detail {
  constexpr const OperationRegistryEntry* find_op(eosio::name code) {
    for (size_t i = 0; i < OPERATION_REGISTRY_SIZE; ++i) {
      if (OPERATION_REGISTRY[i].code == code) return &OPERATION_REGISTRY[i];
    }
    return nullptr;
  }

  constexpr bool source_wallets_unique() {
    for (size_t i = 0; i < EXPENSE_OPERATION_SETS_SIZE; ++i) {
      for (size_t j = i + 1; j < EXPENSE_OPERATION_SETS_SIZE; ++j) {
        if (EXPENSE_OPERATION_SETS[i].source_wallet == EXPENSE_OPERATION_SETS[j].source_wallet) {
          return false;
        }
      }
    }
    return true;
  }

  constexpr bool sets_consistent() {
    for (size_t i = 0; i < EXPENSE_OPERATION_SETS_SIZE; ++i) {
      const auto& s = EXPENSE_OPERATION_SETS[i];
      const auto* adv = find_op(s.advance);
      const auto* dir = find_op(s.direct);
      const auto* rep = find_op(s.report);
      const auto* ref = find_op(s.refund);
      const auto* ovr = find_op(s.overspend);
      if (!adv || !dir || !rep || !ref || !ovr) return false;
      // Кошелёк выплаты: фонд при транзите, иначе пул (99D-25).
      const eosio::name pay = s.pay_wallet();
      // Аванс: кошелёк выплаты → кошелёк-подотчёт.
      if (adv->wallet_op != WalletOp::TRANSFER || adv->wallet_from != pay) return false;
      const eosio::name hold = adv->wallet_to;
      // Прямая оплата: сжигание с кошелька выплаты (подотчёт не задействован).
      if (dir->wallet_op != WalletOp::BURN || dir->wallet_from != pay) return false;
      // Отчёт: сжигание подотчёта.
      if (rep->wallet_op != WalletOp::BURN || rep->wallet_from != hold) return false;
      // Возврат: подотчёт → кошелёк выплаты.
      if (ref->wallet_op != WalletOp::TRANSFER ||
          ref->wallet_from != hold || ref->wallet_to != pay) return false;
      // Перерасход: кошелёк выплаты → подотчёт (зеркало аванса на сумму доплаты).
      if (ovr->wallet_op != WalletOp::TRANSFER ||
          ovr->wallet_from != pay || ovr->wallet_to != hold) return false;
      // Транзит через фонд: обе ноги заданы вместе с фондом и только с ним,
      // переводы без проводки между пулом и фондом, фонд — на счёте 86.
      if (s.has_transit()) {
        const auto* to = find_op(s.to_fund);
        const auto* fr = find_op(s.from_fund);
        if (!to || !fr) return false;
        if (to->wallet_op != WalletOp::TRANSFER || to->wallet_from != s.source_wallet ||
            to->wallet_to != s.fund_wallet || to->debit_account_id != 0) return false;
        if (fr->wallet_op != WalletOp::TRANSFER || fr->wallet_from != s.fund_wallet ||
            fr->wallet_to != s.source_wallet || fr->debit_account_id != 0) return false;
      } else if (s.to_fund.value != 0 || s.from_fund.value != 0) {
        return false;
      }
      if (s.fund_wallet.value != 0 &&
          ledger2_get_wallet_account(s.fund_wallet) != ledger2_accounts::TARGET_RECEIPTS) return false;
    }
    return true;
  }
} // namespace ledger2_expense_sets_detail

static_assert(ledger2_expense_sets_detail::source_wallets_unique(),
              "EXPENSE_OPERATION_SETS: source_wallet должен быть уникален");
static_assert(ledger2_expense_sets_detail::sets_consistent(),
              "EXPENSE_OPERATION_SETS: набор операций не согласован с OPERATION_REGISTRY "
              "(коды/типы wallet-операций/привязка кошельков)");

/**
 * @brief Поиск набора операций шасси расходов по кошельку-источнику.
 */
inline const ExpenseOperationSet* find_expense_operation_set(eosio::name source_wallet) {
  for (size_t i = 0; i < EXPENSE_OPERATION_SETS_SIZE; ++i) {
    if (EXPENSE_OPERATION_SETS[i].source_wallet == source_wallet) {
      return &EXPENSE_OPERATION_SETS[i];
    }
  }
  return nullptr;
}
