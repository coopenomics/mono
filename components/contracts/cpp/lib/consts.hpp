#pragma once

using namespace eosio;

// /**
// \defgroup public_contracts Контракты
// \brief Контракты Кооперативной Экономики
// *
// * Группа содержит контракты, предназначенные для кооперативной экономики. Контракты описывают основные логические 
// * единицы и функциональность для управления и взаимодействия в рамках кооперативной экосистемы. От регистрации 
// * участников до обменных операций - все аспекты кооперативной деятельности регулируются этими контрактами.
// */

// /**
// \defgroup public_consts Константы
// \brief Константы контрактов
// *
// * В этой группе представлены основные константы, используемые в контрактах кооперативной экономики. 
// * Константы обеспечивают стабильность и предсказуемость поведения контрактов, а также упрощают 
// * процесс чтения и понимания кода.
// */

// /**
// \defgroup public_actions Действия
// \brief Методы действий контрактов
// *
// * Действия представляют собой методы, которые можно вызывать в контрактах. Они отвечают за 
// * выполнение определенных задач, таких как создание аккаунта, обновление информации или 
// * осуществление транзакции. Эта группа описывает все доступные действия, которые предоставляют 
// * контракты кооперативной экономики.
// */

// /**
// \defgroup public_tables Таблицы
// \brief Структуры таблиц контрактов
// *
// * Таблицы в контрактах EOSIO используются для хранения состояния контракта на блокчейне. В этой группе 
// * представлены основные структуры данных, которые используются в таблицах контрактов кооперативной экономики. 
// * От сведений о участниках до деталей транзакций - все это сохраняется в таблицах.
// */


// /**
// \defgroup public_structures Структуры
// \brief Структуры контрактов
// *
// * Структуры - это фундаментальные блоки данных, используемые для описания и хранения информации в контрактах. 
// * Эта группа содержит описание основных структур, используемых в контрактах кооперативной экономики. 
// * Они обеспечивают четкую организацию данных и упрощают взаимодействие с контрактом.
// */

//registrator
static constexpr eosio::name _regaccount_action = "joincoop"_n;

//wallet
static constexpr eosio::name _deposit_action = "deposit"_n;
static constexpr eosio::name _withdraw_action = "withdraw"_n;

//funds
static constexpr eosio::name _afund_withdraw_action = "subaccum"_n;
static constexpr eosio::name _efund_withdraw_action = "subexp"_n;

//freedecision
static constexpr eosio::name _free_decision_action = "freedecision"_n;

// marketplace linked actions
static constexpr eosio::name _change_action = "change"_n;
static constexpr eosio::name _product_contribution_action = "productcntr"_n;
static constexpr eosio::name _product_return_action = "productrtrn"_n;
static constexpr eosio::name _marketplace_writeoff_action = "mktwroff"_n;     ///< Списание скоропорта по решению совета (p.mkt.wroff)
static constexpr eosio::name _marketplace_issue_action = "mktissue"_n;        ///< Выдача имущества пайщику в паевой ветке Стола заказов по решению совета (p.mkt.supply)
static constexpr eosio::name _marketplace_return_action = "mktretrn"_n;       ///< Гарантийный возврат: принятие имущества и восстановление паевого взноса по решению совета (p.mkt.return)
static constexpr eosio::name _marketplace_iprop_action = "mktiprop"_n;       ///< Приём имущества паевым взносом инициатора в кооперативный участок по решению совета (p.mkt.invest, задача 99D-27)

// edubridge linked actions
static constexpr eosio::name _edubridge_rid_action = "eduacptrid"_n;          ///< Приём паевого взноса результатом интеллектуальной деятельности преподавателя по решению совета (p.edu.rid)
static constexpr eosio::name _edubridge_guarantee_action = "eduguarantee"_n; ///< Аннулирование подписки по гарантийным условиям (p.edu.access)

// branch linked actions
static constexpr eosio::name _branch_aid_action = "brnaid"_n;                ///< Материальная помощь доверенному КУ по решению совета (p.brn.aid)

// intercoop linked actions (Федерация v4.0, задача 99D-3)
static constexpr eosio::name _intercoop_link_action    = "iclink"_n;         ///< Установление федеративной связи и параметров ребра по решению совета (p.ico.link)
static constexpr eosio::name _intercoop_pause_action   = "icpause"_n;        ///< Временная приостановка федеративной связи (paused) по решению совета (p.ico.link)
static constexpr eosio::name _intercoop_resume_action  = "icresume"_n;       ///< Возобновление федеративной связи после паузы по решению совета (p.ico.link)
static constexpr eosio::name _intercoop_suspend_action = "icsuspend"_n;      ///< Окончательный выход из федеративной связи (suspended) по решению совета (p.ico.link)
static constexpr eosio::name _intercoop_reconcile_action = "reconcile"_n;     ///< Фиксация двустороннего Акта сверки и зачёта в реестре документов (p.ico.clear)

// capitalization linked actions


//capital::debts

static constexpr eosio::name _result_action = "result"_n;

//program_types
static constexpr eosio::name _wallet_program = "wallet"_n; ///< Главный Кошелёк
static constexpr eosio::name _marketplace_program = "marketplace"_n; ///< Кошелёк программы "Маркетплейс"
static constexpr eosio::name _eduparent_program = "eduparent"_n;     ///< ЦПП «Образование» — оферта родителя-слушателя
static constexpr eosio::name _eduteacher_program = "eduteacher"_n;   ///< ЦПП «Образование» — оферта преподавателя

static constexpr eosio::name _source_program = "generator"_n; ///< Кошелёк для генерации по договору УХД
static constexpr eosio::name _capital_program = "capital"_n; ///< Кошелёк программы "Благорост"


static const std::set<eosio::name> soviet_actions = {
    "joincoop"_n, //регистрация пайщика
    "leavecoop"_n, //выход пайщика из кооператива (возврат паевого взноса)
    "freedecision"_n, //свободное решение совета по произвольному вопросу повестки (sov.decision)

    //MEET
    "creategm"_n,//предложение повестки планового общего собрание
    "completegm"_n, //решение общего собрания пайщиков
    "ballot"_n, //бюллетень участника общего собрания пайщиков
    "gmnotify"_n, //уведомление участника общего собрания пайщиков
    //BRANCH
    "branchdec"_n, //решение собрания пайщиков об учреждении кооперативного участка
    "branchliab"_n, //договор о полной материальной ответственности председателя участка (линк в пакет совета)
    "branchauth"_n, //доверенность председателю кооперативного участка (линк в пакет совета)
    "brnaid"_n, //заявление на материальную помощь доверенному участка на повестку совета (p.brn.aid)
    //CAPITAL
    "capitalinvst"_n, //заявление на инвестиции по договору УХД
    "createprj"_n, //повестка проекта Благороста
    "createresult"_n, //клайм прироста благороста из задания
    "createpgprp"_n, //паевой взнос имуществом в программу благороста (решение совета)
    "createdebt"_n, //взять заём под залог будущего задания
    "capresexpns"_n, //произвести выплату по расходам задания
    "capwthdrprog"_n, //произвести возврат накопленных членских взносов по программе на капиталиста
    "capwthdrproj"_n, //произвести возврат накопленных членских взносов по проекту на актора
    "capwthdrres"_n, //произвести возврат из задания

    //WALLET
    "createwthd"_n, //создать заявление на возврат паевого взноса

    //EXPENSE
    "createexp"_n, //служебная записка-смета о расходах (шасси расходов)

    //LEDGER
    "ledgerwthd"_n, //заявление на списание со счета через ledger
    
    //MARKETPLACE
    "authoffs2c"_n, //заявление на взнос имуществом
    "authoffc2r"_n, //заявление на возврат паевого взноса имуществом
    "mktwroff"_n, //проект списания скоропорта на повестку совета (p.mkt.wroff)
    "mktissue"_n, //заявление о выдаче имущества пайщику в паевой ветке на повестку совета (p.mkt.supply)
    "mktretrn"_n, //заявление о внесении паевого взноса имуществом при гарантийном возврате на повестку совета (p.mkt.return)
    "mktiprop"_n, //заявление инициатора о паевом взносе имуществом в кооперативный участок на повестку совета (p.mkt.invest)

    //EDUBRIDGE
    "eduacptrid"_n, //заявление преподавателя о паевом взносе результатом интеллектуальной деятельности на повестку совета (p.edu.rid)
    "eduguarantee"_n, //заявление участника об аннулировании подписки по гарантийным условиям на повестку совета (p.edu.access)

    //INTERCOOP (Федерация v4.0, задача 99D-3)
    "iclink"_n, //установление федеративной связи и параметров ребра на повестку совета (p.ico.link)
    "icpause"_n, //временная приостановка федеративной связи (paused) на повестку совета (p.ico.link)
    "icresume"_n, //возобновление федеративной связи после паузы на повестку совета (p.ico.link)
    "icsuspend"_n, //окончательный выход из федеративной связи (suspended) на повестку совета (p.ico.link)
};

// Допустимые типы предварительных одобрений председателя (soviet::createapprv).
// Храповик approval-types-registry.test.ts сверяет этот набор с вызовами
// Soviet::create_approval в контрактах и с approvalTypesRegistry в docs-templates.
static const std::set<eosio::name> approval_actions = {
    //CAPITAL
    "createappndx"_n, //допуск к проекту по приложению Благороста
    "regcontrib"_n, //договор УХД по приложению Благороста
    "createinvest"_n, //заявление на инвестицию в проект Благороста
    "createresult"_n, //заявление о внесении РИД по проекту Благороста
    "act1result"_n, //акт приёма-передачи РИД в Благорост
    "createpgprp"_n, //заявление о паевом взносе имуществом в программу Благороста
    "act1pgprp"_n, //акт приёма-передачи имущества в программу Благороста
    "createpjprp"_n, //запрос одобрения паевого взноса имуществом в проект Благороста
    "createdebt"_n, //заявление на заём по программе Благороста

    //EDUBRIDGE
    "signcontract"_n, //договор УХД преподавателя по ЦПП Образование
    "signridact"_n, //акт приёма-передачи РИД преподавателя по ЦПП Образование

    //MARKETPLACE
    "act1iprop"_n, //акт приёма-передачи имущества в кооперативный участок Стола заказов

    //BRANCH
    "branchliab"_n, //договор о полной материальной ответственности председателя участка
    "branchauth"_n, //доверенность председателю кооперативного участка
};

//program_ids
static constexpr uint64_t _wallet_program_id = 1;
static constexpr uint64_t _marketplace_program_id = 2;
static constexpr uint64_t _source_program_id = 3;
static constexpr uint64_t _capital_program_id = 4;
static constexpr uint64_t _eduparent_program_id = 5;
static constexpr uint64_t _eduteacher_program_id = 6;



#define HUNDR_PERCENTS 1000000
#define ONE_PERCENT 10000


// Дефайны для основной сети
#define ANO "ano"
#define GATEWAY "gateway"
#define DRAFT "draft"
#define MARKETPLACE "marketplace"
#define SOVIET "soviet"
#define REGISTRATOR "registrator"
#define SYSTEM "eosio"
#define FUND "fund"
#define BRANCH "branch"
#define CAPITAL "capital"
#define WALLET "wallet"
#define LOAN "loan"
#define MEET "meet"
#define LEDGER "ledger"
#define LEDGER2 "ledger2"
#define BILLING "billing"
#define EDUBRIDGE "edubridge"
#define INTERCOOP "intercoop"


/**
* @ingroup public_consts
* @{ 
*/
    // Ведущий сети по умолчанию. Действующего ведущего хранит строка `network`
    // реестра (lib/domain/table_registrator_network.hpp, функция network_lead());
    // эта константа — значение для цепи, где строки ещё нет. Раньше имя
    // называлось `_provider` и было вкомпилировано в каждый контракт.
    static constexpr eosio::name _default_lead = "voskhod"_n;
    static constexpr eosio::name _provider_chairman = "ant"_n;
    
    static constexpr eosio::name _capital = "capital"_n;
    static constexpr eosio::name _ano = "ano"_n;
    static constexpr eosio::name _gateway = "gateway"_n;
    static constexpr eosio::name _wallet = "wallet"_n;
    static constexpr eosio::name _draft = "draft"_n;
    static constexpr eosio::name _marketplace = "marketplace"_n;
    static constexpr eosio::name _soviet = "soviet"_n;
    static constexpr eosio::name _registrator = "registrator"_n;
    static constexpr eosio::name _system = "eosio"_n;
    static constexpr eosio::name _fund = "fund"_n;
    static constexpr eosio::name _branch = "branch"_n;
    static constexpr eosio::name _loan = "loan"_n;
    static constexpr eosio::name _meet = "meet"_n;
    static constexpr eosio::name _ledger = "ledger"_n;
    static constexpr eosio::name _ledger2 = "ledger2"_n;
    static constexpr eosio::name _edubridge = "edubridge"_n;
    static constexpr eosio::name _expense = "expense"_n;
    static constexpr eosio::name _billing = "billing"_n;
    static constexpr eosio::name _intercoop = "intercoop"_n;
    static constexpr eosio::name _power_account = "eosio.power"_n;
    static constexpr eosio::name _saving_account = "eosio.saving"_n;
    
    
    
    static std::vector<name> contracts_whitelist = {
        "ano"_n,
        "gateway"_n,
        "draft"_n,
        "marketplace"_n,
        "soviet"_n,
        "registrator"_n,
        "eosio"_n,
        "fund"_n,
        "branch"_n,
        "wallet"_n,
        "meet"_n,
        "loan"_n,
        "test"_n,
        "contributor"_n,
        "eosio.token"_n,
        "eosio.msig"_n,
        "eosio.wrap"_n,
        "eosio.power"_n,
        "eosio.saving"_n,
        "ledger"_n,
        "ledger2"_n,
        "capital"_n,
        "expense"_n,
        "billing"_n,
        "edubridge"_n,
        "intercoop"_n
        // Добавьте остальные стандартные или пользовательские контракты по необходимости
      };

    static std::vector<name> token_whitelist = {
        "eosio"_n,
        "eosio.vpay"_n,
        "eosio.saving"_n,
        "eosio.bpay"_n,
        "eosio.saving"_n,
        "eosio.power"_n,
        "eosio.ram"_n,
        "eosio.stake"_n
        // Ведущий сети в список не входит: его имя хранит цепь, перевод
        // токена сверяет его отдельно (eosio.token, is_can_transfer).
        // Добавьте другие аккаунты в список по мере необходимости
      };    


    static constexpr eosio::symbol _root_symbol = eosio::symbol(eosio::symbol_code("AXON"), 4); /*!< системный токен */
    static constexpr eosio::symbol _root_govern_symbol = eosio::symbol(eosio::symbol_code("RUB"), 4);

    // Единицы измерения количества имущества marketplace (Эпик 17, L14):
    // количество — fixed-point asset с символом единицы. Точность = младшая
    // единица: KG(3)=граммы, LTR(3)=миллилитры, PCS(0)=штука неделима.
    static constexpr eosio::symbol _unit_kg    = eosio::symbol(eosio::symbol_code("KG"),  3);
    static constexpr eosio::symbol _unit_liter = eosio::symbol(eosio::symbol_code("LTR"), 3);
    static constexpr eosio::symbol _unit_piece = eosio::symbol(eosio::symbol_code("PCS"), 0);
    static const eosio::asset _provider_initial = eosio::asset(1000000, _root_govern_symbol);
    static const eosio::asset _provider_minimum = eosio::asset(3000000, _root_govern_symbol);
    
    static const eosio::asset _provider_org_initial = eosio::asset(10000000, _root_govern_symbol);
    static const eosio::asset _provider_org_minimum = eosio::asset(30000000, _root_govern_symbol);

    static constexpr eosio::name _root_contract = "eosio.token"_n; /*!< системный контракт */
    static constexpr eosio::symbol RAM_symbol{"RAM", 0}; /*!< токен рынка оперативной памяти */
    static constexpr eosio::symbol _ramcore_symbol = eosio::symbol(eosio::symbol_code("RAMCORE"),4); /*!< идентификационный токен рынка оперативной памяти */
    static constexpr uint64_t _ram_price_per_byte = 1; /*!< стоимость 1 байта в эпсилон AXON (0.0001) */
    
    static constexpr uint64_t _register_amount = 10000; /*!< стоимость регистрации нового аккаунта */ 

    static constexpr uint64_t _signature_expiration = 86400 * 365 * 2;
    static constexpr uint64_t _auction_name_length_limit = 12;

    static constexpr uint64_t _deposit_expiration_seconds = 3600;
    
    static constexpr uint64_t _decision_expiration = 30 * 86400;
    
    static constexpr uint64_t _producers_percent = 900000; // 90%
    static constexpr uint64_t _fund_percent = 100000; // 10%

    static constexpr uint64_t MIN_BRANCHES_COUNT = 3; /*!< число кооперативных участков, с которого кооператив переходит на мажоритарную систему управления */

#ifdef IS_TESTNET
    static constexpr uint64_t MIN_BRANCHED_PARTICIPANTS_COUNT = 0; /*!< тестовая сборка: мажоритарная система включается по числу участков, без порога пайщиков */
    static constexpr uint64_t MIN_SOVIET_MEMBERS_COUNT = 1; /*!< минимальное количество членов совета (тест) */
    static constexpr bool ENFORCE_SINGLE_BRANCH_TRUSTEE = false; /*!< один пайщик может возглавлять несколько кооперативных участков (тест) */
#else
    static constexpr uint64_t MIN_BRANCHED_PARTICIPANTS_COUNT = 100; /*!< мажоритарная система включается не раньше, чем в кооперативе 100 активных пайщиков */
    static constexpr uint64_t MIN_SOVIET_MEMBERS_COUNT = 3; /*!< минимальное количество членов совета (прод) */
    static constexpr bool ENFORCE_SINGLE_BRANCH_TRUSTEE = true; /*!< председатель возглавляет ровно один кооперативный участок (прод) */
#endif

/**
* @}
*/

