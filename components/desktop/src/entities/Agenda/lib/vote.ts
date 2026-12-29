/**
 * Кнопки голоса члена совета: что делает нажатие и какая кнопка заблокирована.
 *
 * Повторное нажатие на выбранную кнопку снимает голос — член совета, нажавший
 * не ту кнопку, снимает голос и голосует заново. Другая кнопка до снятия
 * заблокирована: сменить сторону одним нажатием нельзя, контракт отклоняет
 * второй голос. Утверждённое решение подписано протоколом — голос по нему не
 * меняется.
 */
export type VoteSide = 'for' | 'against';

/** Вид выполняемого действия по вопросу повестки — чтобы спиннер крутился ровно на нажатой кнопке. */
export type AgendaActionKind = 'vote-for' | 'vote-against' | 'authorize' | 'decline';

/** Идёт утверждение или отклонение вопроса председателем. */
export function isChairmanAction(action: AgendaActionKind | null | undefined): boolean {
  return action === 'authorize' || action === 'decline';
}

/** Идёт подача или снятие голоса членом совета. */
export function isVotingAction(action: AgendaActionKind | null | undefined): boolean {
  return action === 'vote-for' || action === 'vote-against';
}

/** Сторона голоса члена совета по признакам «голосовал за» и «голосовал против»; null — не голосовал. */
export function votedSide(votedFor: boolean, votedAgainst: boolean): VoteSide | null {
  if (votedFor) return 'for';
  if (votedAgainst) return 'against';
  return null;
}

/** Нажатие кнопки `pressed`: подать голос или снять поданный. */
export function votePress(voted: VoteSide | null, pressed: VoteSide): 'vote' | 'cancel' {
  return voted === pressed ? 'cancel' : 'vote';
}

/** Кнопка `side` заблокирована: решение утверждено либо голос подан за другую сторону. */
export function voteButtonLocked(voted: VoteSide | null, side: VoteSide, authorized: boolean): boolean {
  if (authorized) return true;
  return voted !== null && voted !== side;
}
