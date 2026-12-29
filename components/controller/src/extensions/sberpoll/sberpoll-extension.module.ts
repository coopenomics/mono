import './i18n';
import { Inject, Injectable, Module } from '@nestjs/common';
import {
  APP_RIGHTS,
  DomainError,
  EXTENSION_REPOSITORY,
  PollingProvider,
  RightsGuard,
  bankSafeText,
  describeConfigField,
  getAmountPlusFee,
  platformSettings,
  type ExtensionDomainEntity,
  type ExtensionDomainRepository,
  type PaymentDetails,
} from '@coopenomics/extension-kit';
import {
  LOGGER_PORT,
  ORGANIZATION_PORT,
  PAYMENT_METHOD_PORT,
  PAYMENT_PORT,
  PAYMENT_PROVIDER_REGISTRY_PORT,
  VAT_EXEMPT_NOTE,
  type ILoggerPort,
  type IOrganizationPort,
  type IPaymentMethodPort,
  type IPaymentPort,
  type IPaymentProviderRegistryPort,
  type InnerBankTransferData,
  type InnerPayment,
} from '@coopenomics/innercoop';
import { z } from 'zod';
import { SberpollRights } from './application/access/sberpoll-rights';
import { SberpollAdminResolver } from './application/resolvers/sberpoll-admin.resolver';
import {
  SberStatementPollerService,
  buildShortPaymentMarker,
} from './application/services/sber-statement-poller.service';
import { SberpollLiveFeedService } from './application/services/sberpoll-live-feed.service';
import { SberEnvironment } from './domain/enums/sberpoll.enums';
import { sberpollStoreProviders } from './infrastructure/database/sberpoll-stores';
import { SberpollRepository } from './infrastructure/database/sberpoll.repository';
import { SberAuthService } from './infrastructure/sber/sber-auth.service';
import { SberMtlsHttpClient } from './infrastructure/sber/sber-mtls-http.client';
import { SberStatementClient } from './infrastructure/sber/sber-statement.client';
import { t } from './i18n';

/**
 * Все секреты, токены и `.p12` хранятся в отдельной таблице `sberpoll_credentials`
 * в зашифрованном виде через `SECRET_CIPHER_PORT` (ADR-1).
 * В конфиге расширения в каталоге оставлен только служебный переключатель контура
 * (по умолчанию всегда промышленный контур).
 */
export const defaultConfig = {
  sberEnv: SberEnvironment.PRODUCTION,
};
export const Schema = z.object({
  sberEnv: z
    .enum([SberEnvironment.PRODUCTION, SberEnvironment.SANDBOX])
    .default(SberEnvironment.PRODUCTION)
    .describe(
      describeConfigField({
        label: t('sberpoll.settings.envLabel'),
        note: t('sberpoll.settings.envNote'),
      })
    ),
});
export type IConfig = z.infer<typeof Schema>;

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface ILog {}

/**
 * Собрать строку назначения платежа для QR `ST00012` с устойчивым маркером `Платёж №<id>`
 * и без дублирования `VAT_EXEMPT_NOTE`.
 */
export function buildSberQrPurpose(payment: Pick<InnerPayment, 'hash' | 'memo' | 'secret' | 'username'>): {
  marker: string;
  purpose: string;
} {
  const marker = buildShortPaymentMarker(payment);
  const rawBase = (payment.memo || t('sberpoll.payment.defaultDescription', { username: payment.username })).trim();
  const hasMarkerAlready = rawBase.toUpperCase().includes(marker.toUpperCase());
  const withMarker = hasMarkerAlready
    ? rawBase
    : t('sberpoll.payment.purposeWithMarker', { marker, description: rawBase });
  const hasVatNote = withMarker.toLowerCase().includes(VAT_EXEMPT_NOTE.toLowerCase().replace(/\.$/, ''));
  const fullPurpose = hasVatNote ? withMarker : `${withMarker} ${VAT_EXEMPT_NOTE}`;
  return { marker, purpose: bankSafeText(fullPurpose) };
}

/** Удалить разделитель `|` и переводы строк, чтобы исключить инъекцию полей в QR `ST00012`. */
function sanitizeSt00012Field(value: string): string {
  return bankSafeText(value).replace(/[|\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** Собрать строку QR-кода стандарта `ST00012` с точным расчётом копеек (`Math.round`). */
export function buildSberSt00012Invoice(params: {
  payeeName: string;
  personalAcc: string;
  bankName: string;
  bik: string;
  correspAcc: string;
  amountRub: number;
  purpose: string;
  payeeInn: string;
  kpp: string;
}): string {
  const sumKopecks = Math.round(params.amountRub * 100);
  return [
    'ST00012',
    `Name=${sanitizeSt00012Field(params.payeeName)}`,
    `PersonalAcc=${sanitizeSt00012Field(params.personalAcc)}`,
    `BankName=${sanitizeSt00012Field(params.bankName)}`,
    `BIC=${sanitizeSt00012Field(params.bik)}`,
    `CorrespAcc=${sanitizeSt00012Field(params.correspAcc)}`,
    `Sum=${sumKopecks}`,
    `Purpose=${sanitizeSt00012Field(params.purpose)}`,
    `PayeeINN=${sanitizeSt00012Field(params.payeeInn)}`,
    `KPP=${sanitizeSt00012Field(params.kpp)}`,
  ].join('|');
}

@Injectable()
export class SberpollExtension extends PollingProvider {
  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository: ExtensionDomainRepository,
    @Inject(PAYMENT_PORT) private readonly payments: IPaymentPort,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    @Inject(ORGANIZATION_PORT) private readonly organizations: IOrganizationPort,
    @Inject(PAYMENT_METHOD_PORT) private readonly paymentMethods: IPaymentMethodPort,
    @Inject(PAYMENT_PROVIDER_REGISTRY_PORT) private readonly providerRegistry: IPaymentProviderRegistryPort,
    private readonly repository: SberpollRepository,
    private readonly pollerService: SberStatementPollerService
  ) {
    super();
    this.logger.setContext(SberpollExtension.name);
  }

  name = 'sberpoll';
  extension!: ExtensionDomainEntity<IConfig>;

  public configSchemas = Schema;
  public defaultConfig = defaultConfig;

  public tolerance_percent = 0;
  public fee_percent = 0;

  async initialize(): Promise<void> {
    const extensionData = await this.extensionRepository.findByName(this.name);
    if (!extensionData) {
      throw DomainError.internal('SBERPOLL_CONFIG_NOT_FOUND');
    }

    this.extension = extensionData;
    this.pollerService.tolerancePercent = this.tolerance_percent;

    this.providerRegistry.registerProvider(this.name, this);

    const creds = await this.repository.findCredentials(platformSettings().coopname);
    this.pollerService.startScheduler(creds?.poll_interval_minutes ?? 5);

    this.logger.info(`Расширение ${this.name} инициализировано и зарегистрировано как платёжный провайдер`);
  }

  public async createPayment(hash: string): Promise<PaymentDetails> {
    const payment = await this.payments.findByHash(hash);
    if (!payment) {
      throw DomainError.notFound('SBERPOLL_PAYMENT_NOT_FOUND', { hash });
    }

    const amount = payment.quantity;
    const symbol = payment.symbol;

    const cooperative = await this.organizations.findByUsername(platformSettings().coopname);
    const amountPlusFeeNumber = getAmountPlusFee(amount, this.fee_percent);
    const amount_plus_fee = amountPlusFeeNumber.toFixed(2);
    const fee_amount = (parseFloat(amount_plus_fee) - amount).toFixed(2);
    const fact_fee_percent = amount > 0 ? Math.round((parseFloat(fee_amount) / amount) * 100 * 100) / 100 : 0;

    const paymentMethod = await this.paymentMethods.get({
      username: platformSettings().coopname,
      method_type: 'bank_transfer',
      is_default: true,
    });
    const bankAccount = paymentMethod.data as InnerBankTransferData;

    const { marker, purpose } = buildSberQrPurpose(payment);
    if (payment.id && !payment.secret) {
      await this.payments.update(payment.id, { secret: marker });
    }

    const invoice = buildSberSt00012Invoice({
      payeeName: cooperative?.full_name ?? '',
      personalAcc: bankAccount.account_number,
      bankName: bankAccount.bank_name,
      bik: bankAccount.details.bik,
      correspAcc: bankAccount.details.corr,
      amountRub: Number(amount_plus_fee),
      purpose,
      payeeInn: cooperative?.details.inn ?? '',
      kpp: cooperative?.details.kpp ?? '',
    });

    return {
      data: invoice,
      amount_plus_fee: `${amount_plus_fee} ${symbol}`,
      amount_without_fee: `${amount.toFixed(2)} ${symbol}`,
      fee_amount: `${fee_amount} ${symbol}`,
      fee_percent: this.fee_percent,
      fact_fee_percent,
      tolerance_percent: this.tolerance_percent,
    };
  }

  public async sync(): Promise<void> {
    await this.pollerService.syncIncremental();
  }
}

@Module({
  imports: [],
  providers: [
    ...sberpollStoreProviders,
    SberpollRepository,
    SberMtlsHttpClient,
    SberAuthService,
    SberStatementClient,
    SberStatementPollerService,
    SberpollLiveFeedService,
    SberpollRights,
    { provide: APP_RIGHTS, useExisting: SberpollRights },
    RightsGuard,
    SberpollAdminResolver,
    SberpollExtension,
  ],
  exports: [
    SberpollExtension,
    SberpollRepository,
    SberAuthService,
    SberStatementClient,
    SberStatementPollerService,
  ],
})
export class SberpollExtensionModule {
  constructor(private readonly sberpollExtension: SberpollExtension) {}

  async initialize() {
    await this.sberpollExtension.initialize();
  }
}
