import type { AgendaStepKey } from './onboarding-presets';

export interface OnboardingNetworkContext {
  isLead: boolean;
  isOperator: boolean;
  operator: string | null;
}

/**
 * Вступление в ПК «Восход» обязательно только подключаемым кооперативам,
 * у которых указан оператор-родитель. Ведущий сети, операторы и
 * самостоятельные кооперативы закрывают онбординг после 5 базовых документов.
 */
export function requiresVoskhodMembershipStep(ctx: OnboardingNetworkContext): boolean {
  return !ctx.isLead && !ctx.isOperator && Boolean(ctx.operator);
}

/** Возвращает видимый список ключей повестки онбординга для роли кооператива в сети. */
export function filterOnboardingAgendaKeys(
  keys: AgendaStepKey[],
  ctx: OnboardingNetworkContext,
): AgendaStepKey[] {
  if (requiresVoskhodMembershipStep(ctx)) return keys;
  return keys.filter((key) => key !== 'voskhod_membership');
}

/** Кнопка завершения онбординга открывается, когда приняты все видимые решения совета. */
export function areOnboardingAgendaStepsDone(
  steps: Array<{ type: 'agenda' | 'import'; done: boolean }>,
): boolean {
  const agendaSteps = steps.filter((step) => step.type === 'agenda');
  return agendaSteps.length > 0 && agendaSteps.every((step) => step.done);
}
