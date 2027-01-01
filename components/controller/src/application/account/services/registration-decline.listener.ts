import { Injectable, Inject, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { bankSafeText } from '@coopenomics/extension-kit';
import type { InnerPaymentPayerRequisites } from '@coopenomics/innercoop';
import { PAYMENT_REPOSITORY, PaymentRepository } from '~/domain/gateway/repositories/payment.repository';
import { CANDIDATE_REPOSITORY, CandidateRepository } from '~/domain/account/repository/candidate.repository';
import { PaymentStatusEnum } from '~/domain/gateway/enums/payment-status.enum';
import { PaymentTypeEnum, PaymentDirectionEnum, VAT_EXEMPT_NOTE } from '~/domain/gateway/enums/payment-type.enum';
import type {
  PaymentDetailsDomainInterface,
  PaymentDomainInterface,
} from '~/domain/gateway/interfaces/payment-domain.interface';
import type { ActionDomainInterface } from '~/domain/parser/interfaces/action-domain.interface';
import { generateUniqueHash } from '~/utils/generate-hash.util';
import { RegistratorContract } from 'cooptypes';
import { t } from '~/i18n';

// Имя on-chain события отказа в регистрации — из констант cooptypes, не хардкод.
const REGISTRATOR = RegistratorContract.contractName.production;
const DECLINE_REG_EVENT = `action::${REGISTRATOR}::${RegistratorContract.Actions.DeclineRegistration.actionName}`;

function safeQrField(value: string): string {
  return bankSafeText(value).replace(/[|\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Собрать ГОСТ-строку `ST00012` для обратного платежа по сохранённым банковским
 * реквизитам плательщика (13F-4). Формат `name` (в том числе `ПАО Сбербанк//ФИО//код//`)
 * сохраняется без искажений.
 */
function buildRefundPaymentDetails(
  payer: InnerPaymentPayerRequisites | undefined,
  quantity: number,
  memo: string,
): PaymentDetailsDomainInterface | undefined {
  if (!payer?.name || !payer.account || !payer.bank_name || !payer.bic) return undefined;
  const sumMinor = Math.round(Number(quantity) * 100);
  if (!Number.isFinite(sumMinor) || sumMinor <= 0) return undefined;

  const parts = [
    'ST00012',
    `Name=${safeQrField(payer.name)}`,
    `PersonalAcc=${safeQrField(payer.account)}`,
    `BankName=${safeQrField(payer.bank_name)}`,
    `BIC=${safeQrField(payer.bic)}`,
  ];
  if (payer.corr_account) parts.push(`CorrespAcc=${safeQrField(payer.corr_account)}`);
  parts.push(`Sum=${sumMinor}`);
  parts.push(`Purpose=${safeQrField(memo)}`);
  if (payer.inn) parts.push(`PayeeINN=${safeQrField(payer.inn)}`);
  if (payer.kpp) parts.push(`KPP=${safeQrField(payer.kpp)}`);

  const amountStr = String(quantity);
  return {
    data: parts.join('|') as unknown as Record<string, any>,
    amount_plus_fee: amountStr,
    amount_without_fee: amountStr,
    fee_amount: '0',
    fee_percent: 0,
    fact_fee_percent: 0,
    tolerance_percent: 0,
  };
}

/**
 * Заводит исходящий платёж-возврат при отказе совета в приёме пайщика.
 *
 * Отказ приходит on-chain как registrator::declinereg — он срабатывает и при
 * истечении срока повестки, и при отрицательном консенсусе (>50% совета против,
 * PR #94), через общую decline-callback ветку.
 *
 * На момент отказа взнос по фондам НЕ разносился (confirmreg не было), но реальные
 * деньги пайщика уже у кооператива на расчётном счёте (стоят на расчётах с пайщиком,
 * счёт 76). Заводим исходящий платёж в реестр, чтобы кассир вернул вступительный +
 * мин.паевой. Подтверждение кассиром проводит on-chain возврат: gateway::outcomplete
 * → registrator::refundpay (обратная проводка Дт 76 / Кт 51), см.
 * gateway.interactor.processOutgoingPayment. Отклонить такой возврат нельзя.
 *
 * Хэш платежа-возврата = registration_hash: on-chain исходящий объект (создан
 * declinereg через gateway::createoutpay) идентифицируется этим же хэшем, и
 * completeOutcome({ outcome_hash }) при подтверждении кассой должен совпасть с ним.
 */
@Injectable()
export class RegistrationDeclineListener {
  private readonly logger = new Logger(RegistrationDeclineListener.name);

  constructor(
    @Inject(PAYMENT_REPOSITORY) private readonly paymentRepository: PaymentRepository,
    @Inject(CANDIDATE_REPOSITORY) private readonly candidateRepository: CandidateRepository,
  ) {}

  @OnEvent(DECLINE_REG_EVENT)
  async onDeclineRegistration(action: ActionDomainInterface): Promise<void> {
    const registration_hash = action?.data?.registration_hash as string | undefined;
    if (!registration_hash) return;

    const candidate = await this.candidateRepository.findByRegistrationHash(registration_hash);
    if (!candidate) {
      this.logger.warn(`declinereg: кандидат по registration_hash=${registration_hash} не найден — пропуск возврата`);
      return;
    }

    // Исходный вступительный платёж — источник суммы и номера (№ в QR = hash8).
    const original = await this.paymentRepository.findLatestByUsernameAndType(
      candidate.username,
      PaymentTypeEnum.REGISTRATION,
    );
    if (!original) {
      this.logger.warn(`declinereg: исходный регистрационный платёж для ${candidate.username} не найден — пропуск возврата`);
      return;
    }

    // Идемпотентность: повторный приход события (replay/форк) не плодит возвраты.
    // Но проверяем возврат именно ТЕКУЩЕГО цикла. На повторной подаче после прошлого
    // отказа в БД остаётся возврат прошлого цикла, и его hash совпадает с новым
    // (registration_hash = sha256(username) детерминирован). Возврат текущего цикла
    // создаётся ПОЗЖЕ текущего вступительного платежа — по этому и отличаем. Иначе
    // старый возврат блокировал бы создание нового, latest refund оставался бы старше
    // нового платежа, и фронт завис бы на «платёж принят». Детекция цикла по дате —
    // как в account.interactor (getAccount / resetRegistration / createRegistrationPayment).
    const existingRefund = await this.paymentRepository.findLatestByUsernameAndType(
      candidate.username,
      PaymentTypeEnum.REGISTRATION_REFUND,
    );
    if (
      existingRefund &&
      new Date(existingRefund.created_at).getTime() >= new Date(original.created_at).getTime()
    ) {
      this.logger.debug(
        `declinereg: возврат текущего цикла для ${candidate.username} уже существует (${existingRefund.id}) — пропуск`,
      );
      return;
    }

    const created = await this.paymentRepository.create(
      this.buildRefundRecord(candidate.coopname || original.coopname, candidate.username, registration_hash, original),
    );
    this.logger.log(
      `declinereg: создан возврат ${created.id} для ${candidate.username} на ${original.quantity} ${original.symbol}`,
    );
  }

  private buildRefundRecord(
    coopname: string,
    username: string,
    registration_hash: string,
    original: PaymentDomainInterface,
  ): PaymentDomainInterface {
    const now = new Date();
    const memo = bankSafeText(
      t('account.registrationDeclineListener.refundMemo', {
        hashPrefix: original.hash.slice(0, 8),
        vatExemptNote: VAT_EXEMPT_NOTE,
      }),
    );
    return {
      id: '',
      coopname,
      username,
      quantity: original.quantity,
      symbol: original.symbol,
      type: PaymentTypeEnum.REGISTRATION_REFUND,
      direction: PaymentDirectionEnum.OUTGOING,
      status: PaymentStatusEnum.PENDING,
      memo,
      provider: original.provider,
      secret: generateUniqueHash(),
      payment_details: buildRefundPaymentDetails(original.confirmation?.payer, original.quantity, memo),
      hash: registration_hash,
      expired_at: undefined,
      created_at: now,
      updated_at: now,
    };
  }
}
