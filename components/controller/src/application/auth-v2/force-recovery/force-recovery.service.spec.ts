jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { coopname: 'voskhod' },
}));

import { ForbiddenException } from '@nestjs/common';
import type {
  IForceRecoveryConsentNotifier,
  IForceRecoveryConsentStore,
} from '~/domain/auth-v2/ports/force-recovery-consent.port';
import type {
  ForceRecoveryAssemblyDecision,
  IForceRecoveryAssemblyVerifier,
} from '~/domain/auth-v2/ports/force-recovery-assembly.port';
import type { IRecoveryStrategyRepository } from '~/domain/auth-v2/ports/recovery-strategy.port';
import { RecoveryStrategy } from '~/domain/auth-v2/recovery-strategy/recovery-strategy.types';
import { ForceRecoveryConsentVia, ForceRecoveryService } from './force-recovery.service';
import type { AuditService } from '../audit/audit.service';

const VALID_TX = 'a'.repeat(64);
const USER = {
  id: 'user-uuid-1',
  username: 'victim',
  email: 'victim@coop.test',
  subscriber_id: 'sub-1',
};

function decision(over: Partial<ForceRecoveryAssemblyDecision> = {}): ForceRecoveryAssemblyDecision {
  return {
    txId: VALID_TX,
    coopname: 'voskhod',
    quorumPassed: true,
    acceptedQuestions: [
      { number: 1, title: 'О восстановлении доступа', decision: 'Восстановить доступ пайщику victim' },
    ],
    ...over,
  };
}

function make(opts: {
  granted?: boolean;
  strategy?: RecoveryStrategy | null;
  decision?: ForceRecoveryAssemblyDecision | null;
  user?: typeof USER | null;
  linkFails?: boolean;
} = {}) {
  const consent: IForceRecoveryConsentStore = {
    issueRequest: jest.fn(async () => undefined),
    consumeRequest: jest.fn(async () => ({ targetId: USER.username, initiatorId: 'chief' })),
    markGranted: jest.fn(async () => undefined),
    isGranted: jest.fn(async () => opts.granted ?? false),
    consumeGranted: jest.fn(async () => opts.granted ?? false),
  };
  const notifier: IForceRecoveryConsentNotifier = { notifyConsentRequested: jest.fn(async () => undefined) };
  const assembly: IForceRecoveryAssemblyVerifier = {
    findByTransactionId: jest.fn(async () => (opts.decision === undefined ? decision() : opts.decision)),
  };
  const strategyRepo: IRecoveryStrategyRepository = {
    get: jest.fn(async () => opts.strategy ?? null),
    set: jest.fn(async () => undefined),
  };
  const users = {
    getUserByUsername: jest.fn(async () => {
      if (opts.user === null) throw new Error('USER_NOT_FOUND');
      return opts.user ?? USER;
    }),
  };
  const keyRevocation = {
    revoke: jest.fn(async () => ({ status: 'revoked', targetId: USER.username, sessionsRevoked: 2, mustRecover: true })),
  } as any;
  const recovery = {
    issueForceRecoveryLink: opts.linkFails
      ? jest.fn(async () => { throw new Error('smtp down'); })
      : jest.fn(async () => undefined),
  } as any;
  const twoFactorReset = {
    resetByChairman: jest.fn(async () => true),
  };
  const record = jest.fn(async () => undefined);
  const audit = { record } as unknown as AuditService;
  const service = new ForceRecoveryService(
    consent,
    notifier,
    assembly,
    strategyRepo,
    users as never,
    keyRevocation,
    recovery,
    twoFactorReset as any,
    audit,
  );
  return { service, consent, notifier, assembly, users, keyRevocation, recovery, twoFactorReset, record };
}

const auditEvents = (record: jest.Mock) => record.mock.calls.map((c) => c[0].event);
const auditContext = (record: jest.Mock, event: string) =>
  record.mock.calls.find((c) => c[0].event === event)?.[0].context;

describe('ForceRecoveryService — гейт и сброс (Story 6.9)', () => {
  it('отказ без согласия и без решения собрания → 403 + audit ForceRecoveryDenied, ничего не сбрасывается', async () => {
    const { service, record, recovery, keyRevocation } = make({ granted: false });
    await expect(service.authorize({ targetId: USER.username, initiatorId: 'chief' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(auditEvents(record)).toContain('ForceRecoveryDenied');
    expect(recovery.issueForceRecoveryLink).not.toHaveBeenCalled();
    expect(keyRevocation.revoke).not.toHaveBeenCalled();
  });

  it('разрешает по согласию пайщика (magic-link): ссылка, отзыв ключа и сессий, audit triggered_by chairman', async () => {
    const { service, record, consent, recovery, keyRevocation, twoFactorReset } = make({ granted: true });
    const res = await service.authorize({ targetId: USER.username, initiatorId: 'chief', ip: '1.2.3.4' });

    expect(res).toEqual({ authorized: true, consentVia: ForceRecoveryConsentVia.ParticipantMagicLink, triggeredBy: 'chairman' });
    expect(consent.consumeGranted).toHaveBeenCalledWith(USER.username, 'chief');
    expect(recovery.issueForceRecoveryLink).toHaveBeenCalledWith({
      id: USER.id,
      username: USER.username,
      email: USER.email,
      subscriber_id: USER.subscriber_id,
    });
    expect(keyRevocation.revoke).toHaveBeenCalledWith({
      targetId: USER.username,
      subjectId: USER.id,
      reason: 'force_recovery',
      chairmanId: 'chief',
      ip: '1.2.3.4',
    });
    expect(twoFactorReset.resetByChairman).toHaveBeenCalledWith(USER.id, 'chief', '1.2.3.4', 'force_recovery');
    expect(auditEvents(record)).toContain('ForceRecoveryAuthorized');
    expect(auditContext(record, 'ForceRecoveryAuthorized')).toMatchObject({
      triggered_by: 'chairman',
      consent_via: ForceRecoveryConsentVia.ParticipantMagicLink,
      recovery_link_sent: true,
      key_revoked: true,
      sessions_revoked: 2,
      two_factor_reset: true,
    });
  });

  it('разрешает по решению общего собрания: проверяет кооператив, кворум и упоминание пайщика', async () => {
    const { service, assembly, recovery } = make({ granted: false });
    const res = await service.authorize({
      targetId: USER.username,
      initiatorId: 'chief',
      assemblyDecisionTxId: VALID_TX,
    });
    expect(assembly.findByTransactionId).toHaveBeenCalledWith(VALID_TX);
    expect(res.consentVia).toBe(ForceRecoveryConsentVia.AssemblyDecision);
    expect(recovery.issueForceRecoveryLink).toHaveBeenCalledTimes(1);
  });

  it('поддельный/чужой tx_id и решение без упоминания пайщика → отказ, сброса нет', async () => {
    for (const bad of [
      null,
      decision({ coopname: 'other-coop' }),
      decision({ quorumPassed: false }),
      decision({ acceptedQuestions: [{ title: 'О другом', decision: 'Восстановить доступ пайщику someoneelse' }] }),
    ]) {
      const { service, record, recovery, keyRevocation } = make({ granted: false, decision: bad });
      await expect(
        service.authorize({ targetId: USER.username, initiatorId: 'chief', assemblyDecisionTxId: VALID_TX }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(auditEvents(record)).toContain('ForceRecoveryDenied');
      expect(recovery.issueForceRecoveryLink).not.toHaveBeenCalled();
      expect(keyRevocation.revoke).not.toHaveBeenCalled();
    }
  });

  it('невалидный формат tx_id и нет согласия → отказ без обращения к журналу', async () => {
    const { service, assembly } = make({ granted: false });
    await expect(
      service.authorize({ targetId: USER.username, initiatorId: 'chief', assemblyDecisionTxId: 'not-a-tx' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(assembly.findByTransactionId).not.toHaveBeenCalled();
  });

  it('tx_id с пробелами по краям нормализуется перед проверкой', async () => {
    const { service, assembly, record } = make({ granted: false });
    const res = await service.authorize({
      targetId: USER.username,
      initiatorId: 'chief',
      assemblyDecisionTxId: `  ${VALID_TX}  `,
    });
    expect(res.consentVia).toBe(ForceRecoveryConsentVia.AssemblyDecision);
    expect(assembly.findByTransactionId).toHaveBeenCalledWith(VALID_TX);
    expect(auditContext(record, 'ForceRecoveryAuthorized')).toMatchObject({ assembly_decision_tx: VALID_TX });
  });

  it('стратегия Council → отказ даже с согласием пайщика: доступ восстанавливает совет своим порядком', async () => {
    const { service, consent, record, recovery, keyRevocation } = make({ granted: true, strategy: RecoveryStrategy.Council });
    await expect(service.authorize({ targetId: USER.username, initiatorId: 'chief' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(auditEvents(record)).toContain('ForceRecoveryDenied');
    // Отказ по стратегии не должен сжигать одноразовое согласие пайщика.
    expect(consent.consumeGranted).not.toHaveBeenCalled();
    expect(recovery.issueForceRecoveryLink).not.toHaveBeenCalled();
    expect(keyRevocation.revoke).not.toHaveBeenCalled();
  });

  it('стратегия Council + решение собрания → тоже отказ', async () => {
    const { service, consent, assembly } = make({ strategy: RecoveryStrategy.Council });
    await expect(
      service.authorize({ targetId: USER.username, initiatorId: 'chief', assemblyDecisionTxId: VALID_TX }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(consent.consumeGranted).not.toHaveBeenCalled();
    expect(assembly.findByTransactionId).not.toHaveBeenCalled();
  });

  it('сбой отправки ссылки не отзывает ключ и не пишет ForceRecoveryAuthorized', async () => {
    const { service, record, keyRevocation, twoFactorReset } = make({ granted: true, linkFails: true });
    await expect(service.authorize({ targetId: USER.username, initiatorId: 'chief' })).rejects.toThrow('smtp down');
    expect(keyRevocation.revoke).not.toHaveBeenCalled();
    expect(twoFactorReset.resetByChairman).not.toHaveBeenCalled();
    expect(auditEvents(record)).not.toContain('ForceRecoveryAuthorized');
  });

  it('принудительное восстановление автоматически снимает TOTP пайщика', async () => {
    const { service, twoFactorReset, record } = make({ granted: false });
    await service.authorize({
      targetId: USER.username,
      initiatorId: 'chief',
      assemblyDecisionTxId: VALID_TX,
      ip: '5.6.7.8',
    });
    expect(twoFactorReset.resetByChairman).toHaveBeenCalledWith(USER.id, 'chief', '5.6.7.8', 'force_recovery');
    expect(auditContext(record, 'ForceRecoveryAuthorized')).toMatchObject({ two_factor_reset: true });
  });

  it('requestConsent выдаёт токен, шлёт пайщику и аудитит', async () => {
    const { service, consent, notifier, record, users } = make();
    await service.requestConsent(USER.username, 'chief', null);
    expect(users.getUserByUsername).toHaveBeenCalledWith(USER.username);
    expect(consent.issueRequest).toHaveBeenCalled();
    expect(notifier.notifyConsentRequested).toHaveBeenCalledWith(
      expect.objectContaining({ targetId: USER.username, initiatorId: 'chief', token: expect.any(String) }),
    );
    expect(auditEvents(record)).toContain('ForceRecoveryConsentRequested');
  });

  it('grantConsent по валидному токену помечает согласие + audit; по неверному → 403', async () => {
    const ok = make();
    const res = await ok.service.grantConsent('tok', null);
    expect(res).toEqual({ targetId: USER.username });
    expect(ok.consent.markGranted).toHaveBeenCalledWith(USER.username, 'chief', expect.any(Number));
    expect(auditEvents(ok.record)).toContain('ForceRecoveryConsentGranted');

    const bad = make();
    (bad.consent.consumeRequest as jest.Mock).mockResolvedValueOnce(null);
    await expect(bad.service.grantConsent('bad', null)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
