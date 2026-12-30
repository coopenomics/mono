#pragma once

#include <array>
#include <cstdint>
#include <string_view>

#include <eosio/eosio.hpp>

#include "accounts.hpp"

/**
 * @brief Стандарт кошельков ledger2 (пересмотр 2026-05-05 — финальный реестр + WalletKind).
 *
 * Кошельки ledger2 — это аналитические разрезы бухгалтерских счетов:
 * «куда/откуда движутся средства» на уровне ЦПП и фондов. Учёт остатков
 * денежных средств (счёт 51) живёт на accounts2 через двойную запись;
 * отдельного «зеркального» wallet-а для 51 НЕТ — любая money-in операция
 * сразу адресуется целевому кошельку-назначению.
 *
 * Идентификатор кошелька — `eosio::name` с префиксом `w.<contract>.<waltype>`
 * (по аналогии с операциями `o.<contract>.<verb>` и процессами
 * `p.<contract>.<noun>`). Длина ≤ 13 base32-символов.
 *
 * Группы:
 *   w.wal.* — Паевой фонд (журнал Cr 80) и возвраты пайщикам
 *   w.reg.* — Регистрация (минимальный паевой, вступительные)
 *   w.sov.* — Совет-level фонды (целевое финансирование, использованные паевые)
 *   w.cap.* — Программы паевого фонда (Благорост, Генератор) и займы
 *   w.mkt.* — Стол заказов (паевой резерв под заказ, свободный паевой программы, пул членских взносов участка, выплаты поставщикам)
 *   w.brn.* — Экономика кооперативного участка (персональные кошельки доверенных, общий кошелёк КУ)
 *
 * Sentinel `eosio::name{}` (пустое имя, value=0) — «кошелёк вне системы»
 * для ISSUE (нет wallet_from) и для BURN (нет wallet_to).
 *
 * При первом ISSUE/TRANSFER кошелёк создаётся автоматически по записи
 * из WALLET_REGISTRY. При обнулении available+blocked запись удаляется.
 *
 * Классификация `WalletKind` (ADR-002):
 *   USER_SHARED  — обязателен L3-разрез по пайщику (`ledger2::userwallets`).
 *   COOPERATIVE  — единый кооперативный баланс, без L3.
 *
 * Связь L2↔L3 (ADR-010): отдельный enum имён для L3 не вводится — таблица
 * `userwallets` хранит `wallet_name`, ссылающийся на этот же реестр; запись
 * L3 разрешена только для `kind == USER_SHARED`.
 *
 * @ingroup public_ledger2_consts
 */
struct ledger2_wallets {
  // wallet — паевой фонд + возвраты + ЦК
  static constexpr eosio::name SHARE_FUND_PAY       = "w.wal.share"_n;   ///< Паевой взнос пайщика (USER_SHARED)
  static constexpr eosio::name CK_MEMBER            = "w.wal.member"_n;  ///< ЦК — членская часть пайщика (USER_SHARED)
  static constexpr eosio::name BILLING_FUND_PAY     = "w.wal.bill"_n;    ///< ЦК — биллинг пайщика (USER_SHARED). Решение @ant 2026-06-11: биллинг живёт в леджере оператора (_provider), где каждый кооператив-пайщик — обычный username, поэтому L3-разрез по пайщику. o.bil.fund зачисляет share[username]→bill[username], o.bil.pay списывает bill[username]→sov.infra оператора, o.bil.axn переводит bill[username]→w.bil.axon + инъекция AXON кооперативу.
  static constexpr eosio::name BILLING_AXON_USED    = "w.bil.axon"_n;    ///< Членские взносы, направленные в AXON (COOPERATIVE, счёт 86). Нерасходуемый учётный кошелёк: принимает сумму каждой конвертации o.bil.axn (TRANSFER с w.wal.bill без проводки — внутри 86), чтобы сумма кошельков счёта 86 всегда совпадала с сальдо счёта.
  static constexpr eosio::name WITHDRAWALS_SINK     = "w.wal.wthdrw"_n;  ///< DEPRECATED 2026-05-21: исторический sink возвратов. Оставлен в реестре для исторических L2-балансов (накопленные возвраты до перехода). Не использовать в новых операциях.
  static constexpr eosio::name WITHDRAW_PENDING     = "w.wal.wpend"_n;   ///< Резерв паевого под заявку на возврат (COOPERATIVE-пул). o.wal.wthreq переводит сюда с w.wal.share, o.wal.wthdec возвращает обратно, o.wal.wthcpl сжигает отсюда. Заменил механику blocked/BLOCK/UNBLOCK 2026-05-24.

  // registrator — минимальный паевой + вступительные + суспенс
  static constexpr eosio::name MIN_SHARE_FUND       = "w.reg.minshr"_n;  ///< Минимальный паевой взнос пайщика (USER_SHARED, без сверки соглашений)
  static constexpr eosio::name ENTRANCE_FEES        = "w.reg.entry"_n;   ///< Вступительные взносы (Cr 86, COOPERATIVE)
  static constexpr eosio::name REGISTRATION_PENDING = "w.reg.pend"_n;    ///< Регистрационный взнос в ожидании решения совета (суспенс счёта 76, USER_SHARED, без сверки соглашений — кандидат ещё не член). o.reg.inpay → сюда (Dr 51/Cr 76); o.reg.setmin/setent уносят на 80/86; o.reg.refund сжигает (Dr 76/Cr 51).

  // soviet — членские (инфраструктура) + делегатские + хоз.расходы + использованные паевые
  static constexpr eosio::name INFRA_FEES           = "w.sov.infra"_n;   ///< Членские взносы за инфраструктуру кооп. платформы (COOPERATIVE)
  static constexpr eosio::name DELEGATE_FEES        = "w.sov.delgte"_n;  ///< Делегатские членские взносы (цель CONVERT_TO_AXN, COOPERATIVE)
  static constexpr eosio::name SOV_EXPENSES         = "w.sov.expns"_n;   ///< Фонд обеспечения хозяйственной деятельности (COOPERATIVE, счёт 86). Только транзит: любой хозяйственный расход — участка, программы или самого кооператива — переводится из своего пула на кошелёк фонда (o.brn.tofund / o.edu.tofund / o.sov.tofund) и той же транзакцией списывается с фонда (Дт 86 / Кт 51) или выдаётся авансом. Остаток фонда между транзакциями — ноль, оборот — расходы по факту. Задачи 99D-25, 99D-26 (решение владельца 05.11.2026: фонд — транзит, деньги лежат в пулах).
  static constexpr eosio::name SOV_EXPENSES_USED    = "w.sov.expusd"_n;  ///< Использованные целевые средства до цифрового учёта (COOPERATIVE, счёт 86). Нерасходуемый учётный кошелёк по аналогии с w.sov.mnused: хранит перенесённый при миграции остаток целевых средств, уже потраченных до цифрового учёта (o.mig.spent, TRANSFER с w.sov.expns без проводки), чтобы сумма кошельков счёта 86 совпадала с сальдо счёта.
  static constexpr eosio::name SOV_BUDGET           = "w.sov.budget"_n;  ///< Пул расходов кооператива (COOPERATIVE, счёт 86): средства самого кооператива (не участка и не программы) на хозяйственные расходы — источник шасси расходов для служебных записок председателя совета. Выплата идёт транзитом через фонд обеспечения хозяйственной деятельности (o.sov.tofund), возврат аванса — обратно (o.sov.fmfund). Задача 99D-26.
  static constexpr eosio::name MIN_SHARE_USED       = "w.sov.mnused"_n;  ///< Использованные минимальные паевые взносы (Cr 80 source, перешедшие в 08; COOPERATIVE)
  static constexpr eosio::name NDFL_WITHHELD        = "w.sov.ndfl"_n;   ///< Удержанный НДФЛ к перечислению в бюджет (COOPERATIVE, счёт 68). Кошелёк общекооперативный: в него стекаются удержания ЛЮБОЙ программы, выплатившей доход физлицу (сегодня — материальная помощь доверенному, o.brn.aidtax), а гасит его бухгалтерия единым налоговым платежом (o.sov.taxpay, BURN, Дт 68 / Кт 51). Поэтому кошелёк не принадлежит программе-источнику и назван по кооперативу, а не по участку. Остаток = долг кооператива перед бюджетом; он же ограничивает сумму платежа — перечислить больше удержанного налоговый агент не вправе. Деньги при удержании с расчётного счёта НЕ уходят: кооператив просто выплатил получателю меньше.

  // fund — фонды кооператива на кошельках (задача 99D-25, решение владельца 03.11.2026).
  // Пять стандартных фондов — пять кошельков счёта 86: кошелёк и есть субсчёт фонда.
  // Фонд обеспечения хозяйственной деятельности — SOV_EXPENSES (w.sov.expns, см. soviet).
  static constexpr eosio::name FUND_INDIVISIBLE     = "w.fnd.indiv"_n;   ///< Неделимый фонд (COOPERATIVE, счёт 86). Пополняется отчислением из членского взноса участка по проценту фонда (o.fnd.indiv, fund::accrue инлайн от контракта-источника). Вывод — отдельная задача.
  static constexpr eosio::name FUND_RESERVE         = "w.fnd.resrv"_n;   ///< Резервный фонд (COOPERATIVE, счёт 86). Пополняется o.fnd.resrv тем же путём.
  static constexpr eosio::name FUND_DEVELOPMENT     = "w.fnd.devel"_n;   ///< Фонд развития кооперации (COOPERATIVE, счёт 86). Пополняется o.fnd.devel тем же путём.
  static constexpr eosio::name FUND_MUTUAL          = "w.fnd.mutual"_n;  ///< Фонд социально-экономического взаимодействия и социального обеспечения (фонд №5; до 16.11.2026 — «Фонд взаимного обеспечения»; COOPERATIVE, счёт 86). Транзит материальной помощи пайщикам: сумма на руки переводится с персонального кошелька получателя (o.brn.aidfnd, внутри 86) и списывается с фонда (o.brn.aid, Дт 86 / Кт 51) одной транзакцией. Остаток фонда не растёт, оборот фонда — выплаченная помощь.
  static constexpr eosio::name FUND_SOCIAL_BRANCH   = "w.fnd.social"_n;  ///< Средства фонда социально-экономического взаимодействия и социального обеспечения по кооперативным участкам (USER_SHARED с разрезом по braname участка, счёт 86). Принимает вторые 38,2 % экономии месяца участка — остаток после доли пайщиков, фондов накопления и доли инициатора (o.mkt.social, нога chargeperiod; решение владельца 16.11.2026 по модели методолога 13.11.2026). Пока только пополняется: расход — решением совета, отдельной задачей.

  // capital — единые программные кошельки + займы + пред-импорт
  static constexpr eosio::name LOAN_ISSUED          = "w.cap.loan"_n;    ///< Выданные пайщикам беспроцентные займы (COOPERATIVE; Dr 58 / Cr 51)
  static constexpr eosio::name BLAGOROST_FUND       = "w.cap.blago"_n;   ///< Благорост — единый агрегированный кошелёк программы (USER_SHARED; ADR-009)
  static constexpr eosio::name GENERATOR_FUND       = "w.cap.gen"_n;     ///< Генератор — единый агрегированный кошелёк программы (COOPERATIVE — кооперативный пул, без L3-разреза по пайщику; L3-разрез из ADR-009 отменён из-за несовместимости с CRPS-перераспределением, см. wallets.hpp:107)
  static constexpr eosio::name PREIMP_FUND          = "w.cap.preimp"_n;  ///< Первичный учёт РИД-взносов до перехода на электронный учёт (USER_SHARED; o.cap.preimp / o.cap.drppre)
  static constexpr eosio::name PROGRAM_EXPENSE_POOL = "w.cap.pgexp"_n;   ///< Пул программных расходов ЦПП «Благорост» (COOPERATIVE) — кооперативный кошелёк, из которого шасси expense оплачивает СЗ; пополняется topupprogexp (o.cap.pgtop), паевые L3-кошельки пайщиков (w.cap.blago) при расходах не трогаются

  // marketplace — паевая модель «Стола заказов»: резерв под Order + свободный паевой программы + выплаты
  static constexpr eosio::name MARKETPLACE_ORDER_LOCK = "w.mkt.order"_n;   ///< ЦПП «Стол Заказов» — паевой резерв пайщика под конкретный Order (USER_SHARED, счёт 80). TRANSFER w.wal.share → w.mkt.order на createorder (без проводки); обратный TRANSFER на w.mkt.share при cancel/decline/expire и недовыдаче; BURN с w.mkt.order на issueact2 (Дт 80 / Кт 10 — возврат паевого взноса имуществом).
  static constexpr eosio::name MARKETPLACE_SHARE_FUND = "w.mkt.share"_n;   ///< ЦПП «Стол Заказов» — свободный паевой пайщика в программе (USER_SHARED, счёт 80). Сюда возвращается остаток резерва при отмене/недовыдаче и гарантийном возврате; отсюда в первую очередь фондируется тело любого заказа и доплата по факту (o.mkt.lockp), остаток тела — с w.wal.share (o.mkt.lock); в общий паевой не выводится (действия пайщика нет; консолидация o.mkt.recall только при выходе из кооператива).
  static constexpr eosio::name MARKETPLACE_SECURE_ORDER = "w.mkt.secure"_n; ///< ЦПП «Стол Заказов» — обеспечительная часть паевого взноса пайщика под заказы до их выдачи (USER_SHARED, счёт 80; решение владельца 05.11.2026). Пополняется при заказе, заказе из остатка и доплате по факту (o.mkt.fee с w.mkt.share, без проводки). Уменьшается возвратом неиспользованной части на свободный паевой (o.mkt.refund: отмена, отклонение, истечение, недовыдача, половина при отказе) и переходом на кошелёк к списанию при закрытии выдачи и удержании при отказе (o.mkt.todue → w.mkt.due). Остаток пайщика равен сумме Order.membership_fee его невыданных заказов. До 05.11.2026 эта часть лежала в общем пуле w.mkt.fee и не была видна пайщику; перенос — marketplace::migrate.
  static constexpr eosio::name MARKETPLACE_SECURE_DUE = "w.mkt.due"_n;    ///< ЦПП «Стол Заказов» — обеспечительная часть паевого взноса пайщика к списанию в членский взнос (USER_SHARED, счёт 80; задача 99D-18). Пополняется при закрытии выдачи фактом обеспечительной части заказа (o.mkt.todue с w.mkt.secure) и удержанием при отказе от получения после акцепта (o.mkt.penal с w.mkt.order, o.mkt.todue с w.mkt.secure). Уменьшается гарантийным возвратом на свободный паевой (o.mkt.undue) и списанием по итогу периода участка (chargeperiod: o.mkt.charge → w.mkt.fee → o.brn.common, Дт 80 / Кт 86; остаток пайщику o.mkt.retdue). Сколько и за какой период списывать, контракт знает из своих счётчиков kudues (задача 99D-33): каждое движение по кошельку отражается в них той же транзакцией, сумма строк пайщика равна остатку кошелька. При выходе пайщика остаток списывается немедленно (exitdue).
  static constexpr eosio::name SUPPLIER_PAYMENTS      = "w.mkt.payout"_n;  ///< DEPRECATED 2026-09-10 (задача 99D-16): исторический накопитель выплат поставщикам. Оставлен в реестре для исторического L2-баланса; новые операции его не трогают — выплата списывает обязательство с w.mkt.topay.
  static constexpr eosio::name MARKETPLACE_SUPPLIER_PAYABLE = "w.mkt.topay"_n; ///< Сумма к оплате поставщику за принятое имущество (USER_SHARED по поставщику, счёт 76 — обязательство кооператива). Пополняется приёмкой (o.mkt.purch, Дт 10 / Кт 76); уменьшается выплатой (o.mkt.payout, Дт 76 / Кт 51) и зачётом удержанного гарантийного долга (o.mkt.offset, без проводки — вместе с o.mkt.deduct на w.mkt.debt). Остаток по поставщику равен его кредитовому сальдо 76 без чтения истории (задача 99D-16).
  static constexpr eosio::name MARKETPLACE_INITIATOR    = "w.mkt.invest"_n;  ///< Паевой взнос инициатора в кооперативный участок Стола заказов по договору участия в хозяйственной деятельности (USER_SHARED по инициатору, счёт 80; задача 99D-27, решения владельца 06–07.11.2026). Остаток — паевой взнос инициатора, ещё не транслированный обратно в главный паевой: деньги, внесённые заявлением о трансляции (o.mkt.inv), и имущество по цене приёма (o.mkt.iprop). Возврат паевого взноса из экономии участка считает контракт marketplace по таблицам invbranches / investors; заявлением инициатора возвращённое и неиспользованное переводится на главный паевой (o.mkt.iback). Паевой взнос инициатора на счёте 80 операциями этапа не уменьшается и не увеличивается. Прежние начисления доли инициатора (o.mkt.initr до 99D-27) лежат на этом же кошельке и забираются заявлением без базы возврата.
  static constexpr eosio::name MARKETPLACE_INVEST_POOL  = "w.mkt.ipool"_n;   ///< Пул средств инициаторов кооперативных участков Стола заказов (COOPERATIVE, без счёта; задача 99D-27). По образцу w.cap.pgexp: деньги физически на 51 с момента паевого взноса инициатора, пул — назначение под расход. Наполняется под конкретный расход или материальную помощь участка, когда общего кошелька участка не хватает (o.mkt.ipool), расходуется шасси расходов и выплатой помощи с проводкой Дт 08 / Кт 51 (ИНВ-2), остаток возвращается (o.mkt.iunpool). Разрез по участку ведёт контракт marketplace в таблице invbranches.
  static constexpr eosio::name MARKETPLACE_INVEST_REPAY = "w.mkt.repay"_n;   ///< Возмещение паевых взносов инициаторов кооперативного участка Стола заказов (USER_SHARED с разрезом по braname участка, счёт 86; задача 99D-27). Принимает долю инициаторов из экономии месяца, пока паевые взносы участка не возвращены (o.mkt.repay, Дт 80 / Кт 86); остаток равен сумме, возвращённой инициаторам из экономии, и обеспечивает их возврат паевого взноса. Участком не расходуется. Переплата на границе завершения возврата переводится на w.brn.common (o.mkt.rpsurp).
  static constexpr eosio::name MARKETPLACE_CLAIM_PENDING = "w.mkt.claim"_n;  ///< Непризнанные гарантийные претензии поставщику (USER_SHARED по поставщику, без проводки — до признания претензия не актив). ISSUE по решению совета об отмене сделки (o.mkt.claim); по умолчанию поставщик не согласен и сумма лежит здесь как основание для иска; при признании уходит TRANSFER на w.mkt.debt (o.mkt.admit).
  static constexpr eosio::name MARKETPLACE_SUPPLIER_DEBT = "w.mkt.debt"_n;   ///< Признанный гарантийный долг поставщика (USER_SHARED по поставщику, счёт 76 — дебиторка поставщика). Пополняется o.mkt.admit (Дт 76 / Кт 91); гасится удержанием из следующих выплат поставщику — BURN o.mkt.deduct в нитке заказа (без проводки: обязательство и дебиторка на одном счёте 76 сворачиваются).
  static constexpr eosio::name MARKETPLACE_FEE_POOL   = "w.mkt.fee"_n;     ///< Транзитный пул списанной обеспечительной части «Стола заказов» (COOPERATIVE-пул, счёт 80; задача 99D-18). Обеспечительная часть невыданных заказов с 05.11.2026 лежит на кошельке пайщика w.mkt.secure, не здесь. Назначение пула — транзит списания по итогу периода (chargeperiod) и при выходе пайщика (exitdue): o.mkt.charge либо o.mkt.exfee (w.mkt.due → w.mkt.fee) и в той же транзакции o.brn.common (w.mkt.fee → w.brn.common, Дт 80 / Кт 86), отчисления в фонды и доля инициаторов; прямой перевод с кошелька пайщика на кошелёк участка невозможен (разные username).

  // edubridge — ЦПП «Образование» (приложение «Образовательный мост»)
  static constexpr eosio::name EDU_RID_HOLD          = "w.edu.hold"_n;    ///< ЦПП «Образование» — материалы преподавателя на ответственном хранении (USER_SHARED, счёт 76 — обязательство кооператива перед преподавателем). Пополняется приёмом материалов занятия (o.edu.hold, Дт 08 / Кт 76) и держит их весь гарантийный срок курса; по истечении срока и решению совета переходит в паевой взнос (o.edu.ridshr, TRANSFER → w.edu.share, Дт 76 / Кт 80), по рекламации и отказу совета закрывается возвратом материалов (o.edu.retrid, Дт 76 / Кт 08).
  static constexpr eosio::name EDU_SHARE_FUND        = "w.edu.share"_n;   ///< ЦПП «Образование» — паевой взнос преподавателя по договору участия в хозяйственной деятельности (USER_SHARED, счёт 80). Пополняется приёмом результата интеллектуальной деятельности по решению совета и акту (o.edu.ridshr, TRANSFER с w.edu.hold, Дт 76 / Кт 80). По заявлению преподавателя о трансляции паевого взноса переводится в ЦПП «Цифровой Кошелёк» целиком или частью (o.edu.wthshr, TRANSFER → w.wal.share, без проводки — оба на 80); возврат паевого взноса идёт уже оттуда штатным заявлением о возврате. При выходе из кооператива остаток переносится на главный паевой той же операцией.
  static constexpr eosio::name EDU_MEMBER_FEE        = "w.edu.member"_n;  ///< ЦПП «Образование» — членский взнос пайщика за доступ к курсу (USER_SHARED, счёт 86). Пополняется конвертацией паевого по заявлению (o.edu.conv, Дт 80 / Кт 86); списывается в фонд программы при открытии и продлении подписки (o.edu.fee, TRANSFER → w.edu.fund) и возвращается ученику по Положению ЦПП.

  static constexpr eosio::name EDU_EXPENSE_POOL      = "w.edu.expns"_n;  ///< Пул расходов ЦПП «Образование» (COOPERATIVE) — источник средств шасси расходов для программы. Наполняется под конкретный расход при создании служебной записки (o.edu.expfnd с w.edu.fund), расходуется прямой оплатой по реквизитам (o.edu.spend) либо выдачей аванса под отчёт (o.edu.expadv); неизрасходованный остаток возвращается в фонд (o.edu.expunf). Транзит тот же, что у кооперативного участка: видно, сколько средств программы отдано под расходы.
  static constexpr eosio::name EDU_GUARANTEE_ESCROW  = "w.edu.escrow"_n;  ///< ЦПП «Образование» — взносы, удержанные до конца гарантийного срока курса (COOPERATIVE-пул, счёт 86). Гарантийный срок идёт от даты начала занятий курса; пока он не истёк, участник вправе закрыть подписку и получить возврат, поэтому его взнос целиком уходит сюда сразу после списания в фонд (o.edu.lock) и на расходы программы не идёт. Возвращается в фонд по истечении срока, при отмене и при закрытии подписки (o.edu.unlock).
  static constexpr eosio::name EDU_TEACHER_RESERVE   = "w.edu.teach"_n;   ///< ЦПП «Образование» — резерв выплат преподавателям (COOPERATIVE-пул, счёт 86). Пополняется долей себестоимости из каждого собранного взноса сразу после его списания в фонд (o.edu.allot, TRANSFER с w.edu.fund, без проводки — оба на 86). Расходы программы из него не идут: фонд остаётся свободными средствами, резерв — обещанным преподавателям. Уменьшается расчётом с преподавателем при приёме его результата (o.edu.settle) и высвобождается обратно в фонд, когда оплаченные занятия не состоятся (o.edu.free — отмена подписки).
  static constexpr eosio::name EDU_PROGRAM_FUND      = "w.edu.fund"_n;    ///< ЦПП «Образование» — фонд программы (COOPERATIVE-пул, счёт 86). Пополняется списанием членского взноса ученика в распоряжение общества при открытии и продлении подписки (o.edu.fee, TRANSFER с w.edu.member, без проводки — оба на 86; Положение ЦПП, п. 4.2.2). Расходуется на программу через шасси расходов по решению совета; из него же идут возвраты ученикам по Положению.
  // branch — экономика кооперативного участка (requirement b6 «Экономика КУ», раунд 5: приоритет общего кошелька)
  static constexpr eosio::name BRANCH_PERSONAL        = "w.brn.person"_n;  ///< Персональный кошелёк доверенного/председателя КУ (USER_SHARED по доверенному, счёт 86). Пополняется ручным распределением председателя КУ из общего кошелька (o.brn.release + o.brn.person); расходуется на материальную помощь (o.brn.aid).
  static constexpr eosio::name BRANCH_COMMON          = "w.brn.common"_n;  ///< Общий кошелёк членских взносов кооперативного участка (USER_SHARED с разрезом по braname КУ, счёт 86). Принимает 100% членского взноса при финализации заказа (o.brn.common); далее — ручное распределение доверенным (o.brn.release), оплата расходов КУ (o.brn.spend), закупка впрок. Плановый резерв расходов (30 дней) контролирует бэкенд.
  static constexpr eosio::name BRANCH_DISTRIBUTION_POOL = "w.brn.pool"_n;  ///< Транзитный пул ручного распределения КУ (COOPERATIVE; баланс нулевой вне транзакции). Нужен из-за инварианта walletop «один username на обе стороны»: прямой TRANSFER w.brn.common (разрез по braname) → w.brn.person (разрез по доверенному) невозможен; двухходовка o.brn.release (username = braname) + o.brn.person (username = доверенный) внутри одной транзакции распределения.
  static constexpr eosio::name BRANCH_AID_REQUEST     = "w.brn.aidreq"_n; ///< Материальная помощь по заявлению (COOPERATIVE, счёт 86): сумма заявления переходит на этот кошелёк с w.brn.person при подаче (o.brn.aidreq), возвращается при отказе совета (o.brn.aidret), выплачивается с этого кошелька кассиром (o.brn.aidtax, o.brn.aidfnd). Заменяет механику blocked — свободные средства уменьшаются сразу (решение владельца 08.11.2026).
  static constexpr eosio::name BRANCH_EXPENSE_POOL    = "w.brn.expns"_n;  ///< Пул расходов кооперативного участка (COOPERATIVE) — источник средств шасси расходов для КУ. Наполняется под конкретный расход при создании служебной записки (o.brn.expfnd, username = braname), расходуется прямой оплатой по реквизитам (o.brn.spend) либо выдачей аванса под отчёт (o.brn.expadv); неизрасходованный остаток возвращается в общий кошелёк участка (o.brn.expunf). Транзит нужен и по существу (видно, сколько средств участка отдано под расходы), и технически: шасси расходов требует COOPERATIVE-пул, а w.brn.common ведёт L3-разрез по braname.


  // expense — шасси расходов (подотчёт пайщика, USER_SHARED)
  // Зеркало паттерна w.wal.wpend: кошелёк-резерв на пайщике-получателе ADVANCE-механики.
  // На момент выдачи аванса фиксирует ответственность пайщика; на отчёте — BURN без новой бухпроводки
  // (canal Дт 08 / Кт 51 уже сделан на o.exp.blgadv).
  static constexpr eosio::name ADVANCE_HOLD         = "w.exp.adv"_n;     ///< Подотчётные средства пайщика (USER_SHARED; резерв при ADVANCE-механике шасси расходов)

  // intercoop — Федерация v4.0 (клиринговые расчёты по ребру с кооперативом-партнёром, задача 99D-3).
  // USER_SHARED с разрезом по peer_account на счёте 76 (OTHER_SETTLEMENTS);
  // в exit_policy.hpp закреплён ExitWalletPolicy::BLOCKER — выход организации-партнёра
  // запрещён до обнуления клирингового сальдо и подписания финального Акта сверки.
  static constexpr eosio::name INTERCOOP_CLEARING   = "w.ico.clear"_n;   ///< Клиринговые расчёты по федеративному ребру с кооперативом-партнёром (USER_SHARED по peer_account, счёт 76)
};

/**
 * @brief Тип кошелька второго уровня (ADR-002).
 *
 * USER_SHARED — обязателен L3-разрез по пайщику (`ledger2::userwallets`),
 *               `walletop` требует параметр `username` (Эпик 3).
 * COOPERATIVE  — единый кооперативный баланс, без L3.
 *
 * `WalletKind` обязателен для каждой записи `LEDGER2_WALLET_REGISTRY`
 * (поле без default — попытка добавить элемент без `kind` ломает сборку).
 */
enum class WalletKind : uint8_t {
  USER_SHARED  = 0,
  COOPERATIVE  = 1,
};

/**
 * @brief Справочник кошелька: machine name → human-readable name + kind.
 *
 * `constexpr std::array` + `string_view` — без dynamic init в WASM.
 */
struct Ledger2WalletMeta {
  eosio::name      name;
  std::string_view human_name;
  WalletKind       kind;
  /// Счёт плана ledger2 (`ledger2_accounts::*`), субсчётом которого служит кошелёк (задача 99D-25).
  /// Операция с проводкой двигает кошелёк только по его счёту — проверяется на сборке в operations.hpp.
  /// 0 — учётный кошелёк без счёта (подотчёт пайщика, пул расходов «Благороста»): его проводки идут по другим счетам.
  uint64_t         account;
};

inline constexpr std::array<Ledger2WalletMeta, 52> LEDGER2_WALLET_REGISTRY = {{
  // USER_SHARED (20) — L3-разрез по пайщику (у w.brn.common — по braname КУ)
  { ledger2_wallets::MIN_SHARE_FUND,        "Минимальный паевой взнос",                                 WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::SHARE_FUND_PAY,        "Паевой взнос пайщика",                                     WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::CK_MEMBER,             "ЦК — членская часть пайщика",                              WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BILLING_FUND_PAY,      "ЦК — биллинг пайщика (в леджере оператора)",               WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BLAGOROST_FUND,        "ЦПП «Благорост» — единый кошелёк программы у пайщика",     WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::PREIMP_FUND,           "Первичный учёт РИД-взносов до перехода на электронный учёт", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_ORDER_LOCK,"ЦПП «Стол Заказов» — паевой резерв под заказ у пайщика",  WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_SHARE_FUND,"ЦПП «Стол Заказов» — свободный паевой пайщика в программе", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_SECURE_ORDER,"ЦПП «Стол Заказов» — обеспечительная часть паевого взноса под заказы", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_SECURE_DUE,"ЦПП «Стол Заказов» — обеспечительная часть паевого взноса", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_CLAIM_PENDING,"ЦПП «Стол Заказов» — непризнанные гарантийные претензии поставщику", WalletKind::USER_SHARED, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::MARKETPLACE_SUPPLIER_DEBT,"ЦПП «Стол Заказов» — признанный гарантийный долг поставщика к удержанию", WalletKind::USER_SHARED, ledger2_accounts::OTHER_INCOME_EXPENSES },
  { ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE,"ЦПП «Стол Заказов» — к оплате поставщику за принятое имущество", WalletKind::USER_SHARED, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::MARKETPLACE_INITIATOR,  "ЦПП «Стол Заказов» — паевой взнос инициатора в кооперативный участок", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::MARKETPLACE_INVEST_REPAY, "ЦПП «Стол Заказов» — возмещение паевых взносов инициаторов участка", WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BRANCH_PERSONAL,      "Персональный кошелёк доверенного кооперативного участка",   WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BRANCH_COMMON,         "Общий кошелёк членских взносов кооперативного участка",     WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::ADVANCE_HOLD,          "Подотчётные средства пайщика",                             WalletKind::USER_SHARED, 0 },
  { ledger2_wallets::REGISTRATION_PENDING,  "Регистрационный взнос в ожидании решения совета",          WalletKind::USER_SHARED, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::EDU_EXPENSE_POOL,       "Пул расходов ЦПП «Образование»",                         WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::EDU_PROGRAM_FUND,       "Фонд ЦПП «Образование»",                                WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::EDU_GUARANTEE_ESCROW,   "Взносы ЦПП «Образование», удержанные до конца гарантийного срока", WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::EDU_TEACHER_RESERVE,    "Резерв выплат преподавателям ЦПП «Образование»",          WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::EDU_MEMBER_FEE,        "ЦПП «Образование» — членский взнос пайщика за доступ к курсу", WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::EDU_RID_HOLD,          "ЦПП «Образование» — материалы преподавателя на ответственном хранении", WalletKind::USER_SHARED, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::EDU_SHARE_FUND,        "ЦПП «Образование» — паевой взнос преподавателя по договору", WalletKind::USER_SHARED, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::INTERCOOP_CLEARING,    "Федерация — клиринговые расчёты по ребру с кооперативом-партнёром", WalletKind::USER_SHARED, ledger2_accounts::OTHER_SETTLEMENTS },

  // COOPERATIVE (24) — единый кооперативный баланс, без L3
  // GENERATOR_FUND переведён сюда из USER_SHARED (см. wallets.hpp:64) —
  // CRPS-распределение между сегментами проекта не поддерживает per-user
  // компенсирующие TRANSFER на approvecmmt, поэтому L3-проверка walletop
  // ломала convertsegm у пайщиков, чья доля выросла через CRPS.
  // BILLING_FUND_PAY возвращён в USER_SHARED (решение @ant 2026-06-11):
  // COOPERATIVE-вариант Epic 13 не смыкал поток — конвертация на хабе
  // пополняла bill@voskhod, а расход смотрел bill@спица. В леджере оператора
  // каждый кооператив-пайщик — обычный username, разрез L3 по нему.
  { ledger2_wallets::GENERATOR_FUND,    "ЦПП «Генератор» — единый кошелёк программы",               WalletKind::COOPERATIVE, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::ENTRANCE_FEES,     "Вступительные взносы",                                     WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::WITHDRAWALS_SINK,  "Возвраты паевых взносов пайщикам (deprecated, не используется в новых операциях)", WalletKind::COOPERATIVE, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::WITHDRAW_PENDING,  "Резерв паевого под заявку на возврат",                     WalletKind::COOPERATIVE, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::INFRA_FEES,        "Членские взносы за инфраструктуру кооп. платформы",        WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BILLING_AXON_USED, "Членские взносы, направленные в AXON",                     WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::DELEGATE_FEES,     "Делегатские членские взносы",                              WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::SOV_EXPENSES,      "Фонд обеспечения хозяйственной деятельности",   WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::SOV_EXPENSES_USED, "Использованные целевые средства (до цифрового учёта)",     WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::SOV_BUDGET,        "Пул расходов кооператива",                                 WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::MIN_SHARE_USED,    "Использованные минимальные паевые взносы",                 WalletKind::COOPERATIVE, ledger2_accounts::SHARE_FUND },
  { ledger2_wallets::LOAN_ISSUED,       "Выданные пайщикам беспроцентные займы",                    WalletKind::COOPERATIVE, ledger2_accounts::FINANCIAL_INVESTMENTS },
  { ledger2_wallets::SUPPLIER_PAYMENTS, "Выплаты поставщикам",                                      WalletKind::COOPERATIVE, ledger2_accounts::OTHER_SETTLEMENTS },
  { ledger2_wallets::MARKETPLACE_FEE_POOL, "Транзитный пул списанной обеспечительной части «Стола заказов»", WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BRANCH_DISTRIBUTION_POOL, "Транзитный пул ручного распределения кооперативного участка", WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BRANCH_AID_REQUEST,    "Материальная помощь по заявлению",                          WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::BRANCH_EXPENSE_POOL,   "Пул расходов кооперативного участка",                       WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::PROGRAM_EXPENSE_POOL, "Пул программных расходов ЦПП «Благорост»",              WalletKind::COOPERATIVE, 0 },
  { ledger2_wallets::MARKETPLACE_INVEST_POOL, "Пул средств инициаторов кооперативных участков Стола заказов", WalletKind::COOPERATIVE, 0 },
  { ledger2_wallets::NDFL_WITHHELD,      "Удержанный НДФЛ к перечислению",                          WalletKind::COOPERATIVE, ledger2_accounts::TAX_SETTLEMENTS },
  // fund — фонды кооператива (99D-25): кошелёк = субсчёт 86; хозяйственный — SOV_EXPENSES выше
  { ledger2_wallets::FUND_INDIVISIBLE,   "Неделимый фонд",                                           WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::FUND_RESERVE,       "Резервный фонд",                                           WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::FUND_DEVELOPMENT,   "Фонд развития кооперации",                                 WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::FUND_MUTUAL,        "Фонд социально-экономического взаимодействия и социального обеспечения", WalletKind::COOPERATIVE, ledger2_accounts::TARGET_RECEIPTS },
  { ledger2_wallets::FUND_SOCIAL_BRANCH, "Фонд социально-экономического взаимодействия и социального обеспечения — средства кооперативных участков", WalletKind::USER_SHARED, ledger2_accounts::TARGET_RECEIPTS },
}};

static constexpr size_t LEDGER2_WALLET_REGISTRY_SIZE = LEDGER2_WALLET_REGISTRY.size();

// =====================================================================
// Compile-time валидация реестра.
// =====================================================================
//
// Правила (ADR-002):
//  1. Имена уникальны.
//  2. Имена непустые (sentinel `eosio::name{}` запрещён).
//  3. USER_SHARED-имена соответствуют конвенции `w.<3-char-contract>.<verb>`
//     (символ 0 = 'w', символы 1 и 5 = '.').
//
// Полнота поля `kind` обеспечена структурно: в `Ledger2WalletMeta` поле без
// значения по умолчанию — попытка добавить элемент реестра без явного
// `WalletKind` ломает сборку.
namespace ledger2_wallets_detail {
  // base32 кодирование eosio::name (`.12345abcdefghijklmnopqrstuvwxyz`):
  //   '.' = 0
  //   '1'..'5' = 1..5
  //   'a'..'z' = 6..31
  // 64-битное value делится на 12 5-битных позиций (старшие биты — первый символ);
  // 13-й символ (4 младших бита) для финального реестра не используется (имена ≤ 13 символов).
  static constexpr uint8_t CHAR_DOT = 0;   // '.'
  static constexpr uint8_t CHAR_W   = 28;  // 'w' = 6 + ('w' - 'a') = 6 + 22

  constexpr uint8_t decode_char_at(uint64_t value, size_t pos /* 0..11 */) {
    // pos = 0 — старшие 5 бит (биты 59..63)
    return static_cast<uint8_t>((value >> (59 - 5 * pos)) & 0x1F);
  }

  constexpr bool wallet_names_unique() {
    for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
      for (size_t j = i + 1; j < LEDGER2_WALLET_REGISTRY_SIZE; ++j) {
        if (LEDGER2_WALLET_REGISTRY[i].name == LEDGER2_WALLET_REGISTRY[j].name) return false;
      }
    }
    return true;
  }

  constexpr bool wallet_names_nonempty() {
    for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
      if (LEDGER2_WALLET_REGISTRY[i].name.value == 0) return false;
    }
    return true;
  }

  // ADR-002: USER_SHARED-имена обязаны соответствовать конвенции `w.<contract>.<verb>`.
  // Конкретно: символ 0 = 'w', символ 1 = '.', символ 5 = '.' (после 3-символьного contract).
  constexpr bool user_shared_naming_convention() {
    for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
      const auto& e = LEDGER2_WALLET_REGISTRY[i];
      if (e.kind != WalletKind::USER_SHARED) continue;
      const uint64_t v = e.name.value;
      if (decode_char_at(v, 0) != CHAR_W)   return false;  // 'w'
      if (decode_char_at(v, 1) != CHAR_DOT) return false;  // '.'
      if (decode_char_at(v, 5) != CHAR_DOT) return false;  // '.' после 3-char contract
    }
    return true;
  }
}

static_assert(ledger2_wallets_detail::wallet_names_unique(),
              "LEDGER2_WALLET_REGISTRY: duplicate wallet name detected");
static_assert(ledger2_wallets_detail::wallet_names_nonempty(),
              "LEDGER2_WALLET_REGISTRY: empty eosio::name (sentinel) не должно быть в реестре");
static_assert(ledger2_wallets_detail::user_shared_naming_convention(),
              "LEDGER2_WALLET_REGISTRY: USER_SHARED-имя не соответствует конвенции `w.<3-char-contract>.<verb>`");

/**
 * @brief Возвращает human-readable имя кошелька по его eosio::name.
 *
 * Возвращает пустой `string_view` для незарегистрированных имён и для пустого
 * имени (sentinel — кошелёк вне системы при ISSUE/BURN).
 */
inline constexpr std::string_view ledger2_get_wallet_human_name(eosio::name wallet_name) {
  for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
    if (LEDGER2_WALLET_REGISTRY[i].name == wallet_name) return LEDGER2_WALLET_REGISTRY[i].human_name;
  }
  return std::string_view{};
}

/**
 * @brief Проверяет, что `wallet_name` присутствует в LEDGER2_WALLET_REGISTRY.
 */
inline constexpr bool ledger2_is_known_wallet(eosio::name wallet_name) {
  for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
    if (LEDGER2_WALLET_REGISTRY[i].name == wallet_name) return true;
  }
  return false;
}

/**
 * @brief Запись реестра по имени кошелька; nullptr для незарегистрированного имени.
 * Нужна проверке «кошелёк = субсчёт» в operations.hpp (задача 99D-25).
 */
inline constexpr const Ledger2WalletMeta* ledger2_find_wallet_meta(eosio::name wallet_name) {
  for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
    if (LEDGER2_WALLET_REGISTRY[i].name == wallet_name) return &LEDGER2_WALLET_REGISTRY[i];
  }
  return nullptr;
}

/**
 * @brief Счёт плана ledger2, субсчётом которого служит кошелёк; 0 — кошелёк без счёта
 * либо не из реестра. Контроллер строит по этому полю разбивку счёта по кошелькам.
 */
inline constexpr uint64_t ledger2_get_wallet_account(eosio::name wallet_name) {
  const auto* meta = ledger2_find_wallet_meta(wallet_name);
  return meta ? meta->account : 0;
}

/**
 * @brief Маппинг USER_SHARED-кошелька → требуемый program_id для cross-contract
 * проверки `wallet::users.programs[]` (ADR-004; Story 3.2).
 *
 * Перед операцией на USER_SHARED-кошельке у пайщика должно быть подписано
 * соответствующее программное соглашение в `wallet::users`. Исключение —
 * `w.reg.minshr` (минимальные паевые взносы в момент регистрации, до того
 * как пайщик подпишет ЦК-соглашение).
 *
 * Соответствие program_id ↔ контракт-программа задаётся в lib/consts.hpp:
 *   1 = wallet (ЦК)
 *   3 = source (Генератор)
 *   4 = capital (Благорост)
 */
struct Ledger2WalletProgramMapping {
  eosio::name wallet_name;
  uint64_t    required_program_id; // 0 = исключение (без проверки)
};

inline constexpr std::array<Ledger2WalletProgramMapping, 25> LEDGER2_USER_SHARED_PROGRAM_MAPPING = {{
  { ledger2_wallets::MIN_SHARE_FUND,         0 /* w.reg.minshr — без проверки */    },
  { ledger2_wallets::SHARE_FUND_PAY,         1 /* ЦК */                              },
  { ledger2_wallets::CK_MEMBER,              1 /* ЦК */                              },
  { ledger2_wallets::BILLING_FUND_PAY,       1 /* ЦК — биллинг (USER_SHARED в леджере оператора, решение @ant 2026-06-11) */ },
  { ledger2_wallets::BLAGOROST_FUND,         4 /* Благорост */                       },
  { ledger2_wallets::GENERATOR_FUND,         3 /* Генератор */                       },
  { ledger2_wallets::PREIMP_FUND,            0 /* w.cap.preimp — РИД-учёт до перехода на электронный учёт, без проверки */ },
  { ledger2_wallets::MARKETPLACE_ORDER_LOCK, 2 /* Marketplace */                    },
  { ledger2_wallets::MARKETPLACE_SHARE_FUND, 2 /* Marketplace */                    },
  { ledger2_wallets::MARKETPLACE_SECURE_ORDER, 2 /* Marketplace */                  },
  { ledger2_wallets::MARKETPLACE_SECURE_DUE, 2 /* Marketplace */                    },
  { ledger2_wallets::MARKETPLACE_CLAIM_PENDING, 0 /* w.mkt.claim — контрагент по договору поставки, не участник программы; без проверки */ },
  { ledger2_wallets::MARKETPLACE_SUPPLIER_DEBT, 0 /* w.mkt.debt — то же */ },
  { ledger2_wallets::MARKETPLACE_SUPPLIER_PAYABLE, 0 /* w.mkt.topay — то же: обязательство перед контрагентом */ },
  { ledger2_wallets::MARKETPLACE_INITIATOR,  2 /* Marketplace — паевой взнос по договору участия в хозяйственной деятельности программы «Стол заказов» (99D-27) */ },
  { ledger2_wallets::MARKETPLACE_INVEST_REPAY, 0 /* w.mkt.repay — L3-разрез по braname участка (не по пайщику), без проверки */ },
  { ledger2_wallets::BRANCH_PERSONAL,        0 /* w.brn.person — распределение назначает председатель КУ, программное соглашение не требуется */ },
  { ledger2_wallets::BRANCH_COMMON,          0 /* w.brn.common — L3-разрез по braname КУ (не по пайщику), без проверки */ },
  { ledger2_wallets::FUND_SOCIAL_BRANCH,     0 /* w.fnd.social — L3-разрез по braname КУ (не по пайщику), без проверки */ },
  { ledger2_wallets::ADVANCE_HOLD,           0 /* w.exp.adv — подотчёт пайщика по СЗ; программа-источник проверена контрактом expense, повторная gate не нужна */ },
  { ledger2_wallets::REGISTRATION_PENDING,   0 /* w.reg.pend — кандидат ещё не член, соглашения нет, без проверки */ },
  { ledger2_wallets::EDU_MEMBER_FEE,         5 /* Образование */ }, // w.edu.member — членский взнос по ЦПП «Образование»: конвертация только при подписанной оферте родителя-слушателя (program_id 5, draft 3002)
  { ledger2_wallets::EDU_RID_HOLD,           6 /* Образование-преподавание */ }, // w.edu.hold — материалы на ответственном хранении: приём только при подписанной оферте преподавателя (program_id 6, draft 3004)
  { ledger2_wallets::EDU_SHARE_FUND,         6 /* Образование-преподавание */ }, // w.edu.share — паевой взнос преподавателя по договору: зачисление только при подписанной оферте преподавателя (program_id 6, draft 3004)
  { ledger2_wallets::INTERCOOP_CLEARING,     0 /* w.ico.clear — клиринговые расчёты с организацией-партнёром по ребру федерации, без проверки программного соглашения */ },
}};

/*
 * Что происходит с кошельком пайщика при выходе из кооператива — таблица
 * EXIT_WALLET_POLICY в exit_policy.hpp (соседний файл): она же называет
 * операцию возврата на главный паевой и кошельки, ненулевой остаток которых
 * выход держит. Каждый USER_SHARED-кошелёк отсюда обязан иметь там строку —
 * иначе сборка падает.
 */

/**
 * @brief Возвращает required program_id для USER_SHARED-кошелька.
 *
 * Возвращает 0 если:
 *   - кошелёк не USER_SHARED (запрос не имеет смысла);
 *   - кошелёк USER_SHARED но в списке исключений (например, w.reg.minshr).
 *
 * Если кошелёк USER_SHARED, но его нет в маппинге — `eosio::check(false, ...)`
 * (защита от добавления нового USER_SHARED-кошелька без соответствующей
 * записи в маппинге).
 */
inline uint64_t ledger2_required_program_id(eosio::name wallet_name) {
  for (const auto& m : LEDGER2_USER_SHARED_PROGRAM_MAPPING) {
    if (m.wallet_name == wallet_name) return m.required_program_id;
  }
  // Кошелёк не в маппинге.
  for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
    if (LEDGER2_WALLET_REGISTRY[i].name == wallet_name &&
        LEDGER2_WALLET_REGISTRY[i].kind == WalletKind::USER_SHARED) {
      eosio::check(false,
                   std::string{"ledger2_required_program_id: USER_SHARED-кошелёк "} +
                     wallet_name.to_string() +
                     " не имеет записи в LEDGER2_USER_SHARED_PROGRAM_MAPPING");
    }
  }
  return 0; // не USER_SHARED → без проверки
}

/**
 * @brief Возвращает `WalletKind` кошелька по его `eosio::name` (ADR-002, ADR-010).
 *
 * Для имени, отсутствующего в реестре — `eosio::check(false, ...)` (фейлит tx).
 * Используется на runtime-write-путях, прежде всего в Эпике 3 при walletop с username
 * (валидация подмножества L3 ⊆ L2 USER_SHARED). Здесь же — общий доступ к классификации.
 */
inline WalletKind ledger2_get_wallet_kind(eosio::name wallet_name) {
  for (size_t i = 0; i < LEDGER2_WALLET_REGISTRY_SIZE; ++i) {
    if (LEDGER2_WALLET_REGISTRY[i].name == wallet_name) return LEDGER2_WALLET_REGISTRY[i].kind;
  }
  eosio::check(false, "ledger2_get_wallet_kind: wallet_name отсутствует в LEDGER2_WALLET_REGISTRY");
  return WalletKind::COOPERATIVE; // unreachable
}
