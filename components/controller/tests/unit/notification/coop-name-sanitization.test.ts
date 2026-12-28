import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import {
  isOfficialCoopName,
  resolveCooperativeDisplayName,
  resolveCooperativeNameParts,
} from '~/shared/utils/coop-display-name.util';
import { NotificationService } from '~/application/notification-center/notification.service';
import { ExpenseAdvanceReminderService } from '~/extensions/expenses/application/services/expense-advance-reminder.service';
import { ExpenseProposalStatus } from '~/extensions/expenses/domain/enums/expense-proposal-status.enum';
import { EndorsementService } from '~/application/auth-v2/certificate/endorsement.service';

jest.mock('@coopenomics/extension-kit', () => ({
  ...jest.requireActual('@coopenomics/extension-kit'),
  platformSettings: () => ({
    coopname: 'voskhod',
    frontendUrl: 'https://coop.example',
    timezone: 'Europe/Moscow',
  }),
}));

describe('coop-display-name.util — официальное наименование без coopname', () => {
  it('отвергает пустое значение и технический coopname (без учёта регистра)', () => {
    expect(isOfficialCoopName('', 'voskhod')).toBe(false);
    expect(isOfficialCoopName('   ', 'voskhod')).toBe(false);
    expect(isOfficialCoopName('voskhod', 'voskhod')).toBe(false);
    expect(isOfficialCoopName(' VOSKHOD ', 'voskhod')).toBe(false);
    expect(isOfficialCoopName('ПК «ВОСХОД»', 'voskhod')).toBe(true);
  });

  it('resolveCooperativeDisplayName: short_name → full_name → vars(short_abbr + name) → пусто', () => {
    expect(
      resolveCooperativeDisplayName('voskhod', {
        organization: { short_name: 'ПК «ВОСХОД»', full_name: 'Потребительский кооператив «ВОСХОД»' },
        vars: { shortAbbr: 'ПК', name: 'ВОСХОД' },
      })
    ).toBe('ПК «ВОСХОД»');

    expect(
      resolveCooperativeDisplayName('voskhod', {
        organization: { short_name: 'voskhod', full_name: 'Потребительский кооператив «ВОСХОД»' },
      })
    ).toBe('Потребительский кооператив «ВОСХОД»');

    expect(
      resolveCooperativeDisplayName('voskhod', {
        organization: null,
        vars: { short_abbr: 'ПК', name: 'ВОСХОД' },
      })
    ).toBe('ПК ВОСХОД');

    expect(
      resolveCooperativeDisplayName('voskhod', {
        organization: { short_name: 'voskhod', full_name: 'VOSKHOD' },
        vars: { shortAbbr: 'ПК', name: 'voskhod' },
      })
    ).toBe('');
  });

  it('resolveCooperativeNameParts: vars → карточка организации без дубля аббревиатуры → пусто', () => {
    expect(
      resolveCooperativeNameParts('voskhod', {
        vars: { shortAbbr: 'ПК', name: 'ВОСХОД' },
        organization: { short_name: 'ПК «ВОСХОД»' },
      })
    ).toEqual({ short_abbr: 'ПК', name: 'ВОСХОД' });

    expect(
      resolveCooperativeNameParts('voskhod', {
        vars: { shortAbbr: 'ПК', name: 'voskhod' },
        organization: { short_name: 'ПК «ВОСХОД»' },
      })
    ).toEqual({ short_abbr: '', name: 'ПК «ВОСХОД»' });

    expect(
      resolveCooperativeNameParts('voskhod', {
        vars: null,
        organization: null,
      })
    ).toEqual({ short_abbr: '', name: '' });
  });
});

describe('NotificationService — защита от утечки coopname в тексты уведомлений', () => {
  function makeCenter(opts: {
    orgs?: Record<string, { short_name?: string; full_name?: string } | null>;
    vars?: { short_abbr: string; name: string } | null;
  }) {
    const inserted: any[] = [];
    const outboxRepo = {
      insertIgnoringDuplicates: jest.fn(async (rows: any[]) => {
        inserted.push(...rows);
        return rows.map((_, i) => `id-${i}`);
      }),
    };
    const varsRepo = { get: jest.fn(async () => opts.vars ?? null) };
    const orgRepo = {
      findByUsername: jest.fn(async (u: string) => opts.orgs?.[u] ?? null),
    };
    const service = new NotificationService(outboxRepo as any, varsRepo as any, orgRepo as any);
    return { service, inserted, varsRepo, orgRepo };
  }

  it('заменяет технический coopname в coopShortName (например, от внешнего приложения) на официальное имя', async () => {
    const { service, inserted } = makeCenter({
      orgs: { partner1: { short_name: 'ПК «Партнёр-1»' } },
      vars: { short_abbr: 'ПК', name: 'Партнёр-1' },
    });

    await service.notify({
      coopname: 'partner1',
      workflowId: Workflows.InformationalMailing.id,
      to: { subscriberId: 'sub-1', email: 'u@example.com', username: 'user1' },
      payload: {
        subject: 'Новости',
        bodyHtml: '<p>Текст</p>',
        coopShortName: 'partner1',
        occasion: 'test',
      },
    });

    expect(inserted.length).toBeGreaterThan(0);
    for (const row of inserted) {
      expect(row.payload.coopShortName).toBe('ПК «Партнёр-1»');
    }
  });

  it('заменяет технический coopname в паре short_abbr + name на официальное наименование из vars', async () => {
    const { service, inserted } = makeCenter({
      orgs: { partner1: { short_name: 'ПК «Партнёр-1»' } },
      vars: { short_abbr: 'ПК', name: 'Партнёр-1' },
    });

    await service.notify({
      coopname: 'partner1',
      workflowId: Workflows.EndorsementExpiring.id,
      to: { subscriberId: 'sub-1', email: 'chair@example.com', username: 'chair' },
      payload: {
        chairmanName: 'Иванов И.И.',
        short_abbr: 'ПК',
        name: 'partner1',
        daysLeft: '14',
        expiresAt: '2027-01-10 13:40:00',
      },
    });

    expect(inserted.length).toBeGreaterThan(0);
    for (const row of inserted) {
      expect(row.payload.short_abbr).toBe('ПК');
      expect(row.payload.name).toBe('Партнёр-1');
    }
  });

  it('на сценариях узла-оператора подменяет coopName партнёра на его организацию, а не на имя оператора', async () => {
    const { service, inserted } = makeCenter({
      orgs: {
        voskhod: { short_name: 'ПК «ВОСХОД»' },
        fgrtejiwnynn: { short_name: 'ПК «Горожане»' },
      },
      vars: { short_abbr: 'ПК', name: 'ВОСХОД' },
    });

    await service.notify({
      coopname: 'voskhod',
      workflowId: Workflows.BillingBalanceLow.id,
      to: { subscriberId: 'sub-partner', email: 'partner@example.com', username: 'fgrtejiwnynn' },
      payload: {
        coopName: 'fgrtejiwnynn',
        balance: '100',
        daysLeft: 2,
        walletUrl: 'https://voskhod.example/voskhod/connect/overview',
      },
    });

    expect(inserted.length).toBeGreaterThan(0);
    for (const row of inserted) {
      expect(row.payload.coopName).toBe('ПК «Горожане»');
    }
  });

  it('при отсутствии реквизитов очищает технический coopname до пустой строки, не пропуская его в письмо', async () => {
    const { service, inserted } = makeCenter({ orgs: {}, vars: null });

    await service.notify({
      coopname: 'voskhod',
      workflowId: Workflows.ExpenseAdvanceReportReminder.id,
      to: { subscriberId: 'sub-1', email: 'u@example.com', username: 'user1' },
      payload: {
        coopName: 'voskhod',
        period: '2026-W52',
        count: 1,
        link: 'https://coop.example/voskhod/expenses/abc',
        advances: [{ description: 'Такси', amount: '500,00 RUB', url: 'https://coop.example/voskhod/expenses/abc' }],
      },
    });

    expect(inserted.length).toBeGreaterThan(0);
    for (const row of inserted) {
      expect(row.payload.coopName).toBe('');
    }
  });
});

describe('ExpenseAdvanceReminderService — официальное наименование кооператива в напоминании об авансе', () => {
  const makeProposal = () => ({
    proposal_hash: 'abc123',
    username: 'ivanov',
    status: ExpenseProposalStatus.AUTHORIZED,
    updated_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
    created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
    items: [
      {
        mechanics: 0,
        status: 1,
        recipient_type: 0,
        recipient: 'ivanov',
        description: 'Покупка канцелярии',
        planned_amount: '1500.0000 RUB',
      },
    ],
  });

  it('передаёт short_name организации вместо технического coopname', async () => {
    const proposals = { findByCoopname: jest.fn(async () => [makeProposal()]) };
    const notificationSender = { notifyUser: jest.fn(async (..._args: any[]) => undefined) };
    const organizations = {
      findByUsername: jest.fn(async () => ({ short_name: 'ПК «ВОСХОД»', full_name: 'Потребительский кооператив «ВОСХОД»' })),
    };

    const svc = new ExpenseAdvanceReminderService(proposals as any, notificationSender as any, organizations as any);
    await svc.tick();

    expect(notificationSender.notifyUser).toHaveBeenCalledTimes(1);
    const [, workflowId, payload] = notificationSender.notifyUser.mock.calls[0];
    expect(workflowId).toBe(Workflows.ExpenseAdvanceReportReminder.id);
    expect(payload.coopName).toBe('ПК «ВОСХОД»');
  });

  it('при отсутствии организации не подставляет технический coopname', async () => {
    const proposals = { findByCoopname: jest.fn(async () => [makeProposal()]) };
    const notificationSender = { notifyUser: jest.fn(async (..._args: any[]) => undefined) };
    const organizations = { findByUsername: jest.fn(async () => null) };

    const svc = new ExpenseAdvanceReminderService(proposals as any, notificationSender as any, organizations as any);
    await svc.tick();

    expect(notificationSender.notifyUser).toHaveBeenCalledTimes(1);
    const [, , payload] = notificationSender.notifyUser.mock.calls[0];
    expect(payload.coopName).toBe('');
  });
});

describe('EndorsementService — официальное наименование в предупреждении об истечении заверения', () => {
  it('берёт short_abbr и name из vars, а не технический coopname', async () => {
    const soon = new Date(Date.now() + 10 * 86400 * 1000).toISOString().slice(0, 19);
    const blockchainPort = { getEndorsement: jest.fn(async () => ({ expires_at: soon, cert_key: 'K' })) };
    const accountPort = {
      getAccounts: jest.fn(async () => ({
        items: [{ username: 'chair', provider_account: { subscriber_id: 'sub-chair', email: 'chair@example.com' } }],
      })),
      getDisplayName: jest.fn(async () => 'Иванов Иван'),
    };
    const notificationPort = { notify: jest.fn(async (..._args: any[]) => undefined) };
    const varsPort = { get: jest.fn(async () => ({ coopname: config.coopname, shortAbbr: 'ПК', name: 'ВОСХОД' })) };
    const orgPort = { findByUsername: jest.fn(async () => ({ short_name: 'ПК «ВОСХОД»' })) };
    const logger = { log: jest.fn(), warn: jest.fn() };

    const svc = new EndorsementService(
      blockchainPort as any,
      {} as any,
      {} as any,
      notificationPort as any,
      accountPort as any,
      logger as any,
      varsPort as any,
      orgPort as any
    );

    await expect(svc.warnAboutExpiringEndorsement()).resolves.toEqual({ warned: true });
    expect(notificationPort.notify).toHaveBeenCalledTimes(1);
    const [{ payload }] = notificationPort.notify.mock.calls[0];
    expect(payload.short_abbr).toBe('ПК');
    expect(payload.name).toBe('ВОСХОД');
    expect(payload.name).not.toBe(config.coopname);
  });

  it('без vars берёт наименование из карточки организации с пустым short_abbr', async () => {
    const soon = new Date(Date.now() + 10 * 86400 * 1000).toISOString().slice(0, 19);
    const blockchainPort = { getEndorsement: jest.fn(async () => ({ expires_at: soon, cert_key: 'K' })) };
    const accountPort = {
      getAccounts: jest.fn(async () => ({
        items: [{ username: 'chair', provider_account: { subscriber_id: 'sub-chair', email: 'chair@example.com' } }],
      })),
      getDisplayName: jest.fn(async () => 'Иванов Иван'),
    };
    const notificationPort = { notify: jest.fn(async (..._args: any[]) => undefined) };
    const varsPort = { get: jest.fn(async () => null) };
    const orgPort = { findByUsername: jest.fn(async () => ({ short_name: 'ПК «ВОСХОД»' })) };
    const logger = { log: jest.fn(), warn: jest.fn() };

    const svc = new EndorsementService(
      blockchainPort as any,
      {} as any,
      {} as any,
      notificationPort as any,
      accountPort as any,
      logger as any,
      varsPort as any,
      orgPort as any
    );

    await svc.warnAboutExpiringEndorsement();
    const [{ payload }] = notificationPort.notify.mock.calls[0];
    expect(payload.short_abbr).toBe('');
    expect(payload.name).toBe('ПК «ВОСХОД»');
  });
});
