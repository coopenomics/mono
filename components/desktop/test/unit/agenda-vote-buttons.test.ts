import { describe, expect, it } from 'vitest';

/**
 * Снятие голоса членом совета (задача C28-104, случай sov.cancel.ui.toggle).
 *
 * Повторное нажатие на выбранную кнопку снимает голос; другая кнопка до
 * снятия заблокирована; по утверждённому решению голос не меняется.
 */
const { votedSide, votePress, voteButtonLocked, isChairmanAction, isVotingAction } = await import(
  'src/entities/Agenda/lib/vote'
);

describe('sov.cancel.ui.toggle — кнопки голоса члена совета', () => {
  it('сторона голоса берётся из признаков «за» и «против»', () => {
    expect(votedSide(true, false)).toBe('for');
    expect(votedSide(false, true)).toBe('against');
    expect(votedSide(false, false)).toBeNull();
  });

  it('не голосовал — нажатие любой кнопки подаёт голос, обе кнопки доступны', () => {
    expect(votePress(null, 'for')).toBe('vote');
    expect(votePress(null, 'against')).toBe('vote');
    expect(voteButtonLocked(null, 'for', false)).toBe(false);
    expect(voteButtonLocked(null, 'against', false)).toBe(false);
  });

  it('проголосовал «против» — повторное нажатие «против» снимает голос', () => {
    expect(votePress('against', 'against')).toBe('cancel');
    expect(voteButtonLocked('against', 'against', false)).toBe(false);
  });

  it('проголосовал «против» — «за» заблокирована до снятия голоса', () => {
    expect(voteButtonLocked('against', 'for', false)).toBe(true);
  });

  it('проголосовал «за» — повторное нажатие «за» снимает голос, «против» заблокирована', () => {
    expect(votePress('for', 'for')).toBe('cancel');
    expect(voteButtonLocked('for', 'for', false)).toBe(false);
    expect(voteButtonLocked('for', 'against', false)).toBe(true);
  });

  it('решение утверждено — обе кнопки заблокированы, голос не снимается', () => {
    for (const voted of [null, 'for', 'against'] as const) {
      expect(voteButtonLocked(voted, 'for', true)).toBe(true);
      expect(voteButtonLocked(voted, 'against', true)).toBe(true);
    }
  });

  it('предикаты действий совета различают голосование и действие председателя', () => {
    expect(isVotingAction('vote-for')).toBe(true);
    expect(isVotingAction('vote-against')).toBe(true);
    expect(isVotingAction('authorize')).toBe(false);
    expect(isVotingAction(null)).toBe(false);

    expect(isChairmanAction('authorize')).toBe(true);
    expect(isChairmanAction('decline')).toBe(true);
    expect(isChairmanAction('vote-for')).toBe(false);
    expect(isChairmanAction(undefined)).toBe(false);
  });
});
