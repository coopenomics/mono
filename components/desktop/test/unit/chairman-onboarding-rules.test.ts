import { describe, expect, it } from 'vitest';
import {
  areOnboardingAgendaStepsDone,
  filterOnboardingAgendaKeys,
  requiresVoskhodMembershipStep,
} from '../../extensions/chairman/shared/lib/onboarding-rules';
import type { AgendaStepKey } from '../../extensions/chairman/shared/lib/onboarding-presets';

const ALL_KEYS: AgendaStepKey[] = [
  'wallet_agreement',
  'signature_agreement',
  'privacy_agreement',
  'user_agreement',
  'participant_application',
  'voskhod_membership',
];

describe('правила шагов онбординга председателя', () => {
  it('подключаемый кооператив с оператором сохраняет все 6 шагов', () => {
    const ctx = { isLead: false, isOperator: false, operator: 'voskhod' };
    expect(requiresVoskhodMembershipStep(ctx)).toBe(true);
    expect(filterOnboardingAgendaKeys(ALL_KEYS, ctx)).toEqual(ALL_KEYS);
  });

  it('ведущий сети пропускает шаг вступления в ПК «Восход»', () => {
    const ctx = { isLead: true, isOperator: true, operator: null };
    expect(requiresVoskhodMembershipStep(ctx)).toBe(false);
    expect(filterOnboardingAgendaKeys(ALL_KEYS, ctx)).not.toContain('voskhod_membership');
    expect(filterOnboardingAgendaKeys(ALL_KEYS, ctx)).toHaveLength(5);
  });

  it('оператор сети пропускает шаг вступления в ПК «Восход»', () => {
    const ctx = { isLead: false, isOperator: true, operator: 'voskhod' };
    expect(requiresVoskhodMembershipStep(ctx)).toBe(false);
    expect(filterOnboardingAgendaKeys(ALL_KEYS, ctx)).toHaveLength(5);
  });

  it('самостоятельный кооператив без родителя пропускает шаг вступления в ПК «Восход»', () => {
    const ctx = { isLead: false, isOperator: false, operator: null };
    expect(requiresVoskhodMembershipStep(ctx)).toBe(false);
    expect(filterOnboardingAgendaKeys(ALL_KEYS, ctx)).toHaveLength(5);
  });

  it('завершение открывается, когда выполнены все видимые шаги повестки', () => {
    const doneFive = [
      ...Array.from({ length: 5 }, () => ({ type: 'agenda' as const, done: true })),
      { type: 'import' as const, done: false },
    ];
    expect(areOnboardingAgendaStepsDone(doneFive)).toBe(true);

    const pendingSixth = [
      ...Array.from({ length: 5 }, () => ({ type: 'agenda' as const, done: true })),
      { type: 'agenda' as const, done: false },
      { type: 'import' as const, done: false },
    ];
    expect(areOnboardingAgendaStepsDone(pendingSixth)).toBe(false);
  });
});
