import type {
  PaymentConfirmationDomainInterface,
  PaymentDomainInterface,
  PaymentDetailsDomainInterface,
} from '../interfaces/payment-domain.interface';
import { PaymentStatusEnum } from '../enums/payment-status.enum';
import { PaymentTypeEnum, PaymentDirectionEnum } from '../enums/payment-type.enum';
import type { UserCertificateDomainInterface } from '~/domain/user/interfaces/user-certificate-domain.interface';
import { IndividualCertificateDTO } from '~/application/common/dto/individual-certificate.dto';
import { EntrepreneurCertificateDTO } from '~/application/common/dto/entrepreneur-certificate.dto';
import { OrganizationCertificateDTO } from '~/application/common/dto/organization-certificate.dto';
import { AccountType } from '~/application/account/enum/account-type.enum';
import { t } from '~/i18n';

/**
 * Универсальная доменная сущность платежа
 * Работает как для входящих, так и для исходящих платежей
 */
export class PaymentDomainEntity implements PaymentDomainInterface {
  id?: string;
  coopname: string;
  username: string;
  hash: string;
  quantity: number;
  symbol: string;
  type: PaymentTypeEnum;
  direction: PaymentDirectionEnum;
  status: PaymentStatusEnum;
  provider?: string;
  payment_method_id?: string;
  secret?: string;
  message?: string;
  memo?: string;
  expired_at?: Date;
  completed_at?: Date;
  failed_at?: Date;
  created_at: Date;
  updated_at?: Date;
  payment_details?: PaymentDetailsDomainInterface;
  blockchain_data?: any;
  statement?: any;
  confirmation?: PaymentConfirmationDomainInterface | null;

  // Транзиентный флаг: true — платёж создан вот сейчас в текущем запросе,
  // false — поднят из БД как уже существующий. Нужен вызывающему слою, чтобы
  // отличить «свежесозданный платёж» от «повторно загруженного» и не слать
  // нотификации/события при каждом ре-рендере фронта. Не пишется в БД и не
  // попадает в DTO.
  isNewlyCreated: boolean;

  constructor(data: PaymentDomainInterface, options: { isNewlyCreated?: boolean } = {}) {
    this.id = data.id;
    this.coopname = data.coopname;
    this.username = data.username;
    this.hash = data.hash;
    this.quantity = data.quantity;
    this.symbol = data.symbol;
    this.type = data.type;
    this.direction = data.direction;
    this.status = data.status;
    this.provider = data.provider;
    this.payment_method_id = data.payment_method_id;
    this.secret = data.secret;
    this.message = data.message;
    this.memo = data.memo;
    this.expired_at = data.expired_at;
    this.completed_at = data.completed_at;
    this.failed_at = data.failed_at;
    this.created_at = data.created_at;
    this.updated_at = data.updated_at;
    this.payment_details = data.payment_details;
    this.blockchain_data = data.blockchain_data;
    this.statement = data.statement;
    this.confirmation = data.confirmation ?? null;
    this.isNewlyCreated = options.isNewlyCreated ?? false;
  }

  /**
   * Получить количество и символ в формате строки
   */
  getFormattedAmount(): string {
    return `${this.quantity} ${this.symbol}`;
  }

  /**
   * Проверить, может ли статус быть изменен
   */
  canChangeStatus(options: { allowAwaitingAuthorization?: boolean } = {}): boolean {
    // Платёж «ожидает решения совета» (заведённый до заявок на выплату) кассир
    // не трогает: перевести его дальше может только решение совета. Решение
    // совета об отказе отменяет такой платёж через тот же атомарный переход.
    if (this.status === PaymentStatusEnum.AWAITING_AUTHORIZATION) {
      return options.allowAwaitingAuthorization === true;
    }
    return (
      this.status !== PaymentStatusEnum.COMPLETED &&
      this.status !== PaymentStatusEnum.CANCELLED &&
      this.status !== PaymentStatusEnum.REFUNDED
    );
  }

  /**
   * Получить человекочитаемый статус
   */
  getStatusLabel(): string {
    const statusLabels: Record<PaymentStatusEnum, string> = {
      [PaymentStatusEnum.AWAITING_AUTHORIZATION]: t('gateway.payment.status.pendingCouncil'),
      [PaymentStatusEnum.PENDING]: t('gateway.payment.status.pendingProcessing'),
      [PaymentStatusEnum.PROCESSING]: t('gateway.payment.status.inProgress'),
      [PaymentStatusEnum.PAID]: t('gateway.payment.status.paid'),
      [PaymentStatusEnum.COMPLETED]: t('gateway.payment.status.completed'),
      [PaymentStatusEnum.FAILED]: t('gateway.payment.status.error'),
      [PaymentStatusEnum.EXPIRED]: t('gateway.payment.status.expired'),
      [PaymentStatusEnum.CANCELLED]: t('gateway.payment.status.cancelled'),
      [PaymentStatusEnum.REFUNDED]: t('gateway.payment.status.rejected'),
    };
    return statusLabels[this.status] || this.status;
  }

  /**
   * Получить человекочитаемый тип платежа
   */
  getTypeLabel(): string {
    const typeLabels: Record<PaymentTypeEnum, string> = {
      [PaymentTypeEnum.REGISTRATION]: t('gateway.payment.type.registrationFee'),
      [PaymentTypeEnum.DEPOSIT]: t('gateway.payment.type.shareContribution'),
      [PaymentTypeEnum.WITHDRAWAL]: t('gateway.payment.type.contributionRefund'),
      [PaymentTypeEnum.PAYMENT]: t('gateway.payment.type.payment'),
      [PaymentTypeEnum.REGISTRATION_REFUND]: t('gateway.payment.type.entryAndMinShareRefund'),
      [PaymentTypeEnum.MEMBERSHIP_EXIT]: t('gateway.payment.type.shareRefundOnExit'),
      [PaymentTypeEnum.EXPENSE]: t('gateway.payment.type.expenseReportPayment'),
      [PaymentTypeEnum.EXPENSE_RETURN]: t('gateway.payment.type.advanceUnusedRefund'),
      [PaymentTypeEnum.EXPENSE_OVERSPEND]: t('gateway.payment.type.advanceOverspendSurcharge'),
      [PaymentTypeEnum.AID]: t('gateway.payment.type.financialAid'),
      [PaymentTypeEnum.TAX]: t('gateway.payment.type.ndflTransfer'),
    };
    return typeLabels[this.type] || this.type;
  }

  /**
   * Получить человекочитаемое направление платежа
   */
  getDirectionLabel(): string {
    const directionLabels: Record<PaymentDirectionEnum, string> = {
      [PaymentDirectionEnum.INCOMING]: t('gateway.payment.direction.incoming'),
      [PaymentDirectionEnum.OUTGOING]: t('gateway.payment.direction.outgoing'),
    };
    return directionLabels[this.direction] || this.direction;
  }

  /**
   * Получить соответствующий хеш для типа платежа
   */
  getSpecificHash(): { [key: string]: string } {
    const hashValue = this.hash || '';
    if (this.direction === PaymentDirectionEnum.OUTGOING) {
      return { outcome_hash: hashValue };
    } else {
      return { income_hash: hashValue };
    }
  }

  /**
   * Преобразовать в DTO для GraphQL (без sensitive данных)
   */
  toDTO(usernameCertificate?: UserCertificateDomainInterface | null): any {
    // Вспомогательная функция для создания сертификата DTO
    const createCertificateDTO = (
      certificate: UserCertificateDomainInterface | null
    ): IndividualCertificateDTO | EntrepreneurCertificateDTO | OrganizationCertificateDTO | null => {
      if (!certificate) return null;

      switch (certificate.type) {
        case AccountType.individual:
          return new IndividualCertificateDTO(certificate);
        case AccountType.entrepreneur:
          return new EntrepreneurCertificateDTO(certificate);
        case AccountType.organization:
          return new OrganizationCertificateDTO(certificate);
        default:
          return null;
      }
    };

    return {
      id: this.id,
      coopname: this.coopname,
      username: this.username,
      username_certificate: createCertificateDTO(usernameCertificate || null),
      hash: this.hash,
      ...this.getSpecificHash(), // Добавляем конкретный хеш
      quantity: this.quantity,
      symbol: this.symbol,
      type: this.type,
      direction: this.direction,
      status: this.status,
      provider: this.provider,
      payment_method_id: this.payment_method_id,
      message: this.message,
      memo: this.memo,
      expired_at: this.expired_at,
      completed_at: this.completed_at,
      failed_at: this.failed_at,
      created_at: this.created_at,
      updated_at: this.updated_at,
      payment_details: this.payment_details,
      blockchain_data: this.blockchain_data,
      statement: this.statement,
      confirmation: this.confirmation ?? null,
      formatted_amount: this.getFormattedAmount(),
      status_label: this.getStatusLabel(),
      type_label: this.getTypeLabel(),
      direction_label: this.getDirectionLabel(),
      can_change_status: this.canChangeStatus(),
      is_final: ![PaymentStatusEnum.PENDING, PaymentStatusEnum.PROCESSING].includes(this.status),
    };
  }
}
