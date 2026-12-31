#include "../../../domain/core/gamification/gamification.hpp"
/**
 * @brief Миграция контракта capital — восстановление инварианта сумм голосования
 *        у проекта, поставленного на голосование до исправления расчёта.
 *
 * Контекст: calculate_voting_amounts считал equal_voting_amount независимым
 * делением пула на число голосующих и добавлял к нему весь остаток от деления.
 * При остатке >= 2 сумма active_voting_amount + equal_voting_amount выходила
 * больше total_voting_pool, и submitvote отбивал любой голос проверкой
 * «(Общая сумма голосов + Равная не голосующая сумма) должны равняться сумме
 * на распределении». Расчёт исправлен, но у проекта, уже стоящего на
 * голосовании, суммы записаны в таблицу, а пересчитать их нечем: пересчёт
 * живёт в startvoting, который требует статус active, а обратного перехода из
 * voting в active в контракте нет.
 *
 * Действие: у проекта kBrokenVotingProjectId в кооперативе
 * kBrokenVotingCoopname привести equal_voting_amount к остатку пула после
 * активной части — ровно то, что теперь считает calculate_voting_amounts.
 * Остальные поля сумм верны и не трогаются.
 *
 * Идемпотентно: повторный вызов после успешного прогона — no-op (пишем только
 * при расхождении). На окружениях, где такого проекта нет, — no-op.
 * Вызывается автоматически при деплое (playbooks/contracts/deploy-contract.yml).
 *
 * Прежняя миграция (total_debt_amount в capital::projects) проведена на всех
 * окружениях и удалена: действие миграции несёт только незакрытый переход,
 * иначе оно копит уже отработавший код.
 *
 * @ingroup public_actions
 * @ingroup public_capital_actions
 *
 * @note Авторизация требуется от аккаунта: @p _capital
 */
/**
 * @brief Пересчёт уровней по исправленной шкале.
 *
 * Прежнее начисление считалось один раз от требования стартового уровня, а
 * накопленная энергия делилась на сотню линейно — коэффициент роста при
 * перескоке не применялся вовсе. Из-за этого один крупный вклад поднимал на
 * кратно большее число уровней: при базе 10 000 ₽ и коэффициенте 1.5 взнос в
 * миллион давал сотню уровней вместо десяти.
 *
 * Пересчёт прогоняет накопленные вклады участника через исправленную шкалу с
 * нуля: сумма расходуется последовательно, требование каждого пройденного
 * уровня списывается по своей — уже большей — величине. Идемпотентно: повторный
 * прогон приводит к тому же значению и не пишет, если оно уже верное.
 */
static void recalculate_levels(eosio::name coopname) {
  auto state = Capital::State::get_global_state(coopname);
  const auto& config = state.config;

  Capital::contributor_index contributors(_capital, coopname.value);

  for (auto itr = contributors.begin(); itr != contributors.end(); ++itr) {
    // Накопленные вклады по всем ролям: ровно то, за что начислялись уровни.
    const int64_t total_minor =
        itr->contributed_as_investor.amount +
        itr->contributed_as_creator.amount +
        itr->contributed_as_author.amount +
        itr->contributed_as_coordinator.amount +
        itr->contributed_as_contributor.amount +
        itr->contributed_as_propertor.amount;

    // Шкала считается С НУЛЯ: прежние level/energy получены по сломанной
    // формуле и опорой служить не могут.
    const auto progress = Capital::Gamification::apply_contribution_to_levels(
        static_cast<double>(total_minor), 1, 0.0, config);

    const uint32_t new_level = progress.level;
    const double new_energy = progress.energy;

    // Пишем только при расхождении: иначе повторный прогон миграции жёг бы
    // RAM-платежи и историю действий без изменения состояния.
    const bool same_level = itr->level == new_level;
    const bool same_energy = std::fabs(itr->energy - new_energy) < 1e-9;
    if (same_level && same_energy) {
      continue;
    }

    contributors.modify(itr, RamPayer::of(contributors, coopname), [&](auto &c) {
      c.level = new_level;
      c.energy = new_energy;
    });
  }
}

/**
 * @brief Вынос текстов проектов из памяти цепи.
 *
 * Описание и приглашение проекта теперь хранятся в базе контроллера, а в цепи
 * остаётся их sha256 (см. lib/core/text_digest.hpp). Старые строки
 * держат полный текст — на восходе это 345 КБ из 406 КБ таблицы проектов.
 * Шаг заменяет текст его хешем прямо в цепи: хеш считается от тех же байтов,
 * которые лежат в строке, поэтому совпадает с тем, что посчитает контроллер от
 * своей копии текста. Контроллер при такой дельте текст в базе не трогает и
 * сверяет его хеш с цепью.
 *
 * Работа идёт порциями: за вызов переводится не больше kDigestBytesPerCall
 * байт текста. Все 61 проект восхода за один вызов заняли 203 мс CPU при
 * лимите транзакции 290 мс (замер 23.09.2026) — впритык. Если осталось ещё,
 * вызов пишет «бюджет исчерпан», и раскатка повторяет migrate.
 *
 * Идемпотентно: строка, где уже лежит хеш или пусто, не переписывается.
 */
static constexpr uint64_t kDigestBytesPerCall = 100 * 1024;

static void digest_project_texts(eosio::name coopname) {
  Capital::project_index projects(_capital, coopname.value);
  uint64_t digested_bytes = 0;

  for (auto itr = projects.begin(); itr != projects.end(); ++itr) {
    const bool description_done = TextDigest::is_digest(itr->description);
    const bool invite_done = TextDigest::is_digest(itr->invite);
    if (description_done && invite_done) {
      continue;
    }

    if (digested_bytes >= kDigestBytesPerCall) {
      eosio::print("migrate capital: тексты проектов переведены частично, бюджет исчерпан — продолжит следующий вызов");
      return;
    }

    digested_bytes += itr->description.size() + itr->invite.size();
    projects.modify(itr, RamPayer::of(projects, coopname), [&](auto &p) {
      if (!description_done) p.description = TextDigest::of(p.description);
      if (!invite_done) p.invite = TextDigest::of(p.invite);
    });
  }
}

/**
 * @brief Одноразовая идемпотентная корректировка global_available_invest_pool
 *        для ПК «ВОСХОД» по итогам годовой сверки 2026 года (0C1-34).
 *
 * Контекст: 23–24.10.2026 с расчётного счёта были выплачены возвраты паевых
 * взносов пайщикам (270 000 RUB) после трансляции wthshare без уменьшения
 * global_available_invest_pool. С учётом ранних инвестиций до 14.05 (+9 700),
 * летних проектных аллокаций (-38 502) и неинвестиционных взносов (-33 900)
 * счётчик global_available_invest_pool завышен ровно на 207 298.0000 RUB.
 *
 * Идемпотентность: защищена хвостовым полем state.migration_version >= 1.
 * Повторный вызов migrate — no-op. На тестовых/свежих стендах с меньшим
 * остатком пула корректировка не списывается, но версия всё равно фиксируется:
 * иначе более поздний деплой после случайного пополнения пула применил бы её
 * задним числом. После подтверждения на проде шаг удаляется в следующем релизе.
 */
static void adjust_voskhod_invest_pool_2026() {
  static const eosio::name kCoop = "voskhod"_n;
  static const eosio::asset kCorrection = eosio::asset(2072980000LL, _root_govern_symbol); // 207 298.0000 RUB
  static constexpr uint32_t kMigrationVer = 1;

  Capital::global_state_table states(_capital, _capital.value);
  auto itr = states.find(kCoop.value);
  if (itr == states.end()) {
    return;
  }
  if (itr->migration_version.has_value() && itr->migration_version.value() >= kMigrationVer) {
    return;
  }

  const bool can_adjust = itr->global_available_invest_pool >= kCorrection;
  const eosio::asset pool     = Capital::State::ext_or_zero(itr->program_expense_pool, _root_govern_symbol);
  const eosio::asset reserved = Capital::State::ext_or_zero(itr->program_expense_reserved, _root_govern_symbol);
  states.modify(itr, RamPayer::of(states), [&](auto &s) {
    if (can_adjust) {
      s.global_available_invest_pool -= kCorrection;
    }
    s.program_expense_pool     = pool;
    s.program_expense_reserved = reserved;
    s.migration_version        = kMigrationVer;
  });
}

void capital::migrate() {
  require_auth(_capital);

  // Одноразовая корректировка завышенного Инвест-пула ПК «ВОСХОД» (0C1-34).
  adjust_voskhod_invest_pool_2026();

  // Перевод старых текстов в хеши — второй шаг выноса (см. TextDigest::PHASE2):
  // прежний контроллер записал бы хеш в базу вместо текста.
  if (TextDigest::PHASE2) digest_project_texts("voskhod"_n);

  // Уровни пересчитываются у всех участников кооператива: сломанная формула
  // начисления действовала на всех, кто вносил вклады.
  recalculate_levels("voskhod"_n);

  // Проект «Системный логотип v1»: пул 8128.8320 RUB на 3 голосующих, остаток
  // от деления — 2, поэтому equal был записан на 0.0001 RUB больше нужного.
  static const eosio::name kBrokenVotingCoopname = "voskhod"_n;
  static const uint64_t kBrokenVotingProjectId = 12;

  Capital::project_index projects(_capital, kBrokenVotingCoopname.value);

  auto project_itr = projects.find(kBrokenVotingProjectId);
  if (project_itr == projects.end()) {
    return;
  }

  const eosio::asset expected_equal =
    project_itr->voting.amounts.total_voting_pool - project_itr->voting.amounts.active_voting_amount;

  if (project_itr->voting.amounts.equal_voting_amount == expected_equal) {
    return;
  }

  projects.modify(project_itr, RamPayer::of(projects, project_itr->coopname), [&](auto &p) {
    p.voting.amounts.equal_voting_amount = expected_equal;
  });
}
