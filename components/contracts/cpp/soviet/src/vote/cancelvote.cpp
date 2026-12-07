/**
 * @brief Снятие голоса членом совета
 *
 * Член совета снимает свой голос «за» или «против» по решению, которое ещё
 * не утверждено. После снятия голос не учитывается ни в решении, ни в
 * протоколе: фабрика документов считает голоса по истории действий, и снятие
 * аннулирует последний голос этого члена совета. Проголосовать заново можно
 * любым вариантом; сменить сторону, не сняв голос, нельзя — второй голос
 * отклоняют votefor и voteagainst.
 *
 * Снятый голос «за» пересчитывает консенсус по тому же порогу, что votefor:
 * больше половины состава совета.
 *
 * @param coopname Наименование кооператива
 * @param member Наименование члена совета, снимающего свой голос
 * @param decision_id Идентификатор решения
 * @ingroup public_actions
 * @ingroup public_soviet_actions

 * @note Авторизация требуется от аккаунта: @p member или @p permission_level{member, "provide"_n}
 */
void soviet::cancelvote(eosio::name coopname, eosio::name member, uint64_t decision_id) {
  if (!has_auth(member)) {
    require_auth(permission_level{member, "provide"_n});
  } else {
    require_auth(member);
  }

  decisions_index decisions(_soviet, coopname.value);
  auto decision = decisions.find(decision_id);
  eosio::check(decision != decisions.end(), "SOVIET_DECISION_NOT_FOUND: Решение не найдено");

  // Утверждённое решение подписано протоколом с подсчётом голосов: снятие
  // голоса после утверждения разошлось бы с подписанным протоколом.
  eosio::check(!decision->authorized, "SOVIET_DECISION_AUTHORIZED: Решение уже утверждено, голос снять нельзя");

  auto vote_for_it = std::find(decision->votes_for.begin(), decision->votes_for.end(), member);
  auto vote_against_it = std::find(decision->votes_against.begin(), decision->votes_against.end(), member);
  eosio::check(vote_for_it != decision->votes_for.end() || vote_against_it != decision->votes_against.end(),
               "SOVIET_VOTE_NOT_FOUND: Голоса члена совета по этому решению нет");

  auto board = get_board_by_type_or_fail(coopname, "soviet"_n);
  uint64_t total_members = board.get_members_count();
  uint64_t consensus_percent = 50;

  decisions.modify(decision, RamPayer::of(decisions, coopname), [&](auto& row) {
    auto for_it = std::find(row.votes_for.begin(), row.votes_for.end(), member);
    if (for_it != row.votes_for.end())
      row.votes_for.erase(for_it);

    auto against_it = std::find(row.votes_against.begin(), row.votes_against.end(), member);
    if (against_it != row.votes_against.end())
      row.votes_against.erase(against_it);

    // Порог тот же, что в votefor: «за» больше половины состава совета.
    row.approved = row.votes_for.size() * 100 > total_members * consensus_percent;
  });
}
