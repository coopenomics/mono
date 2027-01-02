import { Injectable, Inject, Logger } from '@nestjs/common';
import type { SetPaymentStatusInputDomainInterface } from '~/domain/gateway/interfaces/set-payment-status-domain-input.interface';
import type { InternalPaymentFiltersDomainInterface } from '~/domain/gateway/interfaces/payment-filters-domain.interface';
import type {
  PaginationInputDomainInterface,
  PaginationResultDomainInterface,
} from '~/domain/common/interfaces/pagination.interface';
import { PaymentDomainEntity } from '~/domain/gateway/entities/payment-domain.entity';
import { GatewayBlockchainPort, GATEWAY_BLOCKCHAIN_PORT } from '~/domain/gateway/ports/gateway-blockchain.port';
import { PaymentRepository, PAYMENT_REPOSITORY } from '~/domain/gateway/repositories/payment.repository';
import { PaymentStatusEnum } from '~/domain/gateway/enums/payment-status.enum';
import { PaymentDirectionEnum, PaymentTypeEnum, VAT_EXEMPT_NOTE } from '~/domain/gateway/enums/payment-type.enum';
import type { PaymentDomainInterface } from '~/domain/gateway/interfaces/payment-domain.interface';
import type { CreateInitialPaymentInputDomainInterface } from '~/domain/gateway/interfaces/create-initial-payment-input-domain.interface';
import type { CreateDepositPaymentInputDomainInterface } from '~/domain/gateway/interfaces/create-deposit-payment-input-domain.interface';
import type { CreateSystemOutgoingPaymentInputDomainInterface } from '~/domain/gateway/interfaces/create-system-outgoing-payment-input-domain.interface';
import config from '~/config/config';
import type { CompleteIncomeDomainInterface } from '~/domain/gateway/interfaces/complete-income-domain.interface';
import type { CompleteOutcomeDomainInterface } from '~/domain/gateway/interfaces/complete-outcome-domain.interface';
import { generateUniqueHash } from '~/utils/generate-hash.util';
import { ProviderPort, PROVIDER_PORT } from '~/domain/gateway/ports/provider.port';
// Интерактор сам реализует порт, объявленный доменом кошелька: раньше между
// ними стоял адаптер, пробрасывавший десять методов один в один, и ради него
// инфраструктура импортировала приложение — отсюда цикл модулей шлюза.
import type { GatewayInteractorPort } from '~/domain/wallet/ports/gateway-interactor.port';
// Заявление на вывод описано в домене кошелька — там же, где порт, через
// который его подают. В домене шлюза лежал второй такой интерфейс, поле в поле
// совпадавший с этим.
import type { CreateWithdrawInputDomainInterface } from '~/domain/wallet/interfaces/create-withdraw-input-domain.interface';
import { SystemDomainPort, SYSTEM_DOMAIN_PORT } from '~/domain/system/interfaces/system-domain.port';
import { AccountDomainService, ACCOUNT_DOMAIN_SERVICE } from '~/domain/account/services/account-domain.service';
import { AccountType } from '~/application/account/enum/account-type.enum';
import { PaymentMethodRepository, PAYMENT_METHOD_REPOSITORY } from '~/domain/common/repositories/payment-method.repository';
import type { PaymentDetailsDomainInterface } from '~/domain/gateway/interfaces/payment-domain.interface';
import { AccountDomainPort, ACCOUNT_DOMAIN_PORT } from '~/domain/account/ports/account-domain.port';
import { EXPENSE_CHASSIS_PORT, type IExpenseChassisPort } from '@coopenomics/innercoop';
import { QuantityUtils, DomainError, chainErrorCode, standDaySeconds } from '@coopenomics/extension-kit';
import { PayoutRequestService } from '../services/payout-request.service';
import type { PayoutRequestDomainInterface } from '~/domain/gateway/repositories/payout-request.repository';
import { t } from '~/i18n';

/**
 * Интерактор домена gateway для управления платежами (просмотр, изменение статуса и создание)
 *
 * Особенности работы с истечением платежей:
 * - Все новые платежи (регистрация и депозит) автоматически получают срок истечения +24 часа
 * - При создании нового платежа проверяется наличие активного платежа того же типа
 * - Истекшие платежи автоматически обновляются в статус EXPIRED при создании новых платежей
 * - Доступен отдельный метод expireOutdatedPayments() для периодической очистки
 */
/**
 * Срок оплаты паевого взноса, суток: после него неоплаченный взнос истекает.
 * Сутки — по шкале времени стенда (extension-kit): в работе настоящие, на
 * стенде со сжатым временем — короче, как у остальных сроков приложений.
 */
export const DEPOSIT_PAYMENT_TTL_DAYS = 3;

@Injectable()
export class GatewayInteractor implements GatewayInteractorPort {
  private readonly logger = new Logger(GatewayInteractor.name);

  constructor(
    @Inject(GATEWAY_BLOCKCHAIN_PORT)
    private readonly gatewayBlockchainPort: GatewayBlockchainPort,
    @Inject(PAYMENT_REPOSITORY)
    private readonly paymentRepository: PaymentRepository,
    @Inject(ACCOUNT_DOMAIN_PORT)
    private readonly accountDomainPort: AccountDomainPort,
    @Inject(PROVIDER_PORT)
    private readonly providerPort: ProviderPort,
    @Inject(SYSTEM_DOMAIN_PORT)
    private readonly systemDomainPort: SystemDomainPort,
    @Inject(ACCOUNT_DOMAIN_SERVICE)
    private readonly accountDomainService: AccountDomainService,
    @Inject(PAYMENT_METHOD_REPOSITORY)
    private readonly paymentMethodRepository: PaymentMethodRepository,
    @Inject(EXPENSE_CHASSIS_PORT)
    private readonly expenseChassis: IExpenseChassisPort,
    private readonly payoutRequests: PayoutRequestService
  ) {}

  /**
   * Создать дату истечения платежа
   * @param hours количество часов до истечения. -1 = бессрочный платеж
   * @returns дата истечения
   */
  private createPaymentExpirationDate(hours: number): Date | undefined {
    if (hours === -1) {
      return undefined; // Бессрочный платеж
    }
    return new Date(Date.now() + hours * 60 * 60 * 1000);
  }

  /**
   * Получить платежи с фильтрацией (универсальный метод с поддержкой секрета)
   */
  async getPayments(
    filters: InternalPaymentFiltersDomainInterface,
    options: PaginationInputDomainInterface
  ): Promise<PaginationResultDomainInterface<PaymentDomainEntity>> {
    const result = await this.paymentRepository.getAllPayments(filters, options);

    // Преобразуем результаты в доменные сущности
    const items = result.items.map((item) => new PaymentDomainEntity(item));

    return {
      items,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
    };
  }

  /**
   * Установить статус платежа (работает для входящих и исходящих платежей)
   */
  async setPaymentStatus(
    data: SetPaymentStatusInputDomainInterface,
    options: { allowAwaitingAuthorization?: boolean } = {}
  ): Promise<PaymentDomainEntity> {
    try {
      const payment = await this.paymentRepository.findById(data.id);
      if (!payment) {
        throw DomainError.notFound('GATEWAY_PAYMENT_NOT_FOUND', { id: data.id });
      }

      const paymentEntity = new PaymentDomainEntity(payment);
      const statusEnum = data.status as unknown as PaymentStatusEnum;

      // Проверяем можно ли изменить статус
      if (!paymentEntity.canChangeStatus(options)) {
        throw DomainError.conflict('GATEWAY_PAYMENT_STATUS_CHANGE_FORBIDDEN', { status: payment.status });
      }
      // Платёж уже в обработке (наша метка PROCESSING): повторное подтверждение
      // возвращает текущее состояние и второй проводки не запускает.
      if (payment.status === PaymentStatusEnum.PROCESSING && statusEnum === PaymentStatusEnum.PAID) {
        return new PaymentDomainEntity(payment);
      }
      if (payment.status === PaymentStatusEnum.PROCESSING) {
        throw DomainError.conflict('GATEWAY_PAYMENT_STATUS_CHANGE_FORBIDDEN', { status: payment.status });
      }

      if (statusEnum === PaymentStatusEnum.PAID) {
        return await this.markPaidAndProcess(payment, data.message);
      }

      let refundNote: string | undefined;
      if (statusEnum === PaymentStatusEnum.CANCELLED) {
        // Отклонение входящего платежа, который принял эквайринг: деньги уже у
        // провайдера, вернуть их должен он. Возврат идёт ДО смены статуса.
        // Отклонение исходящего платежа, зарегистрированного через gateway::outcomes,
        // проводим в цепи до смены статуса в БД (аудит 99D-44).
        if (payment.direction === PaymentDirectionEnum.INCOMING) {
          refundNote = await this.refundIncomingOnCancel(payment);
        } else if (payment.direction === PaymentDirectionEnum.OUTGOING) {
          await this.declineOutgoingOnChain(payment, data.message);
        }
      }

      const result = await this.transitionPaymentStatus(payment, statusEnum);

      // Отмена расчётного платежа (возврат остатка либо доплата перерасхода)
      // снимает блокировку отчёта на исходном платеже аванса (C28-120).
      if (statusEnum === PaymentStatusEnum.CANCELLED) {
        await this.resetAdvanceReportStateIfSettlement(result);
      }

      // Сохраняем причину изменения статуса (например, причину отклонения платежа),
      // строка о возврате у провайдера дописывается к причине кассира.
      const message = [data.message, refundNote].filter((part) => !!part).join(' ') || data.message;
      if (message !== undefined && result.id) {
        await this.paymentRepository.update(result.id, { message });
      }

      const fresh = result.id ? await this.paymentRepository.findById(result.id) : null;
      return new PaymentDomainEntity(fresh ?? result);
    } catch (error: any) {
      // Настоящую причину отдаём как есть: до 25.09.2026 любой сбой, в том числе
      // отказ сменить статус проведённого платежа, выдавался за «платёж не найден».
      this.logger.error(`Не удалось обновить статус платежа: ${error.message}`);
      throw error;
    }
  }

  /** Атомарный перевод статуса; проигравший гонку получает текущее состояние или отказ. */
  private async transitionPaymentStatus(
    payment: PaymentDomainInterface,
    status: PaymentStatusEnum
  ): Promise<PaymentDomainInterface> {
    const result = await this.paymentRepository.setPaymentStatusIf(payment.id!, status, payment.status);
    if (result) return result;
    return await this.resolveStatusConflict(payment.id!, status);
  }

  private async resolveStatusConflict(id: string, requested: PaymentStatusEnum): Promise<PaymentDomainInterface> {
    const current = await this.paymentRepository.findById(id);
    if (!current) {
      throw DomainError.notFound('GATEWAY_PAYMENT_NOT_FOUND', { id });
    }
    const sameOrDone =
      current.status === requested ||
      (requested === PaymentStatusEnum.PAID &&
        [PaymentStatusEnum.PAID, PaymentStatusEnum.PROCESSING, PaymentStatusEnum.COMPLETED].includes(current.status)) ||
      (requested === PaymentStatusEnum.CANCELLED && current.status === PaymentStatusEnum.CANCELLED);
    if (!sameOrDone) {
      throw DomainError.conflict('GATEWAY_PAYMENT_STATUS_CHANGE_FORBIDDEN', { status: current.status });
    }
    return current;
  }

  private async refundIncomingOnCancel(payment: PaymentDomainInterface): Promise<string | undefined> {
    const provider = payment.provider ? this.providerPort.getProvider(payment.provider) : undefined;
    if (!provider || typeof provider.refundPayment !== 'function') return undefined;
    const refund = await provider.refundPayment(payment.hash);
    if (!refund?.refunded) return undefined;
    return t('gateway.gatewayInteractor.providerRefundNote', { amount: refund.amount ?? '' });
  }

  /** Подтверждение оплаты: атомарно занять обработку и провести платёж один раз. */
  private async markPaidAndProcess(payment: PaymentDomainInterface, message?: string): Promise<PaymentDomainEntity> {
    const paid = await this.transitionPaymentStatus(payment, PaymentStatusEnum.PAID);
    if (paid.status !== PaymentStatusEnum.PAID) {
      return new PaymentDomainEntity(paid);
    }
    if (message !== undefined && paid.id) {
      await this.paymentRepository.update(paid.id, { message });
    }
    // PROCESSING — метка занятой обработки: повторный/одновременный вызов
    // (кассир или уведомление провайдера) её проигрывает и второй проводки не делает.
    const processing = await this.paymentRepository.setPaymentStatusIf(
      paid.id!,
      PaymentStatusEnum.PROCESSING,
      PaymentStatusEnum.PAID
    );
    if (!processing) {
      const current = await this.paymentRepository.findById(paid.id!);
      return new PaymentDomainEntity(current ?? paid);
    }
    return new PaymentDomainEntity(await this.processClaimedPayment(processing));
  }

  private async processClaimedPayment(processing: PaymentDomainInterface): Promise<PaymentDomainInterface> {
    if (processing.direction === PaymentDirectionEnum.INCOMING) {
      await this.processIncomingPayment(processing);
    }
    if (processing.direction === PaymentDirectionEnum.OUTGOING) {
      await this.processOutgoingPayment(processing);
    }
    const after = await this.paymentRepository.findById(processing.id!);
    if (after?.status !== PaymentStatusEnum.PROCESSING) {
      return after ?? processing;
    }
    // Обработчик типа не тронул статус — возвращаем оплаченный, а не вечный PROCESSING.
    const restored = await this.paymentRepository.setPaymentStatusIf(
      processing.id!,
      PaymentStatusEnum.PAID,
      PaymentStatusEnum.PROCESSING
    );
    return restored ?? (await this.paymentRepository.findById(processing.id!)) ?? after;
  }

  /**
   * Провести отказ исходящего платежа в цепи (`gateway::outdecline`).
   * Расходы по СЗ (`EXPENSE` / `EXPENSE_OVERSPEND`) в `gateway::outcomes` не ведутся.
   */
  private async declineOutgoingOnChain(payment: PaymentDomainInterface, reason?: string): Promise<void> {
    if (
      payment.type === PaymentTypeEnum.EXPENSE ||
      payment.type === PaymentTypeEnum.EXPENSE_OVERSPEND ||
      !payment.hash
    ) {
      return;
    }
    try {
      await this.gatewayBlockchainPort.declineOutcome({
        coopname: payment.coopname,
        outcome_hash: payment.hash,
        reason: reason?.trim() ?? '',
      });
    } catch (e: any) {
      if (chainErrorCode(e) === 'GATEWAY_OUTCOME_NOT_FOUND') { // enum-literal: код отказа контракта gateway из текста ошибки цепи, перечисления кодов цепи нет
        // Тот же отказ приходит, когда исход уже исполнен и стёрт из цепи:
        // историю смотрим до того, как считать отмену безопасной.
        const resolution = await this.gatewayBlockchainPort.getOutcomeResolution(payment.coopname, payment.hash);
        if (resolution === 'completed') {
          throw DomainError.conflict('GATEWAY_OUTCOME_ALREADY_COMPLETED', { hash: payment.hash });
        }
        this.logger.warn(
          `Отклонение исходящего платежа ${payment.hash}: объекта в gateway::outcomes нет (${resolution ?? 'не было в цепи'}) — фиксируем CANCELLED в БД`
        );
        return;
      }
      throw e;
    }
  }

  /**
   * Снимает флаг ожидания расчёта (`report_state`, `reported_amount`) с
   * исходного платежа выдачи аванса (hash = item_hash), когда расчётный платёж
   * (EXPENSE_RETURN / EXPENSE_OVERSPEND) отменён либо не прошёл в цепь.
   */
  private async resetAdvanceReportStateIfSettlement(payment: PaymentDomainInterface): Promise<void> {
    if (
      payment.type !== PaymentTypeEnum.EXPENSE_RETURN &&
      payment.type !== PaymentTypeEnum.EXPENSE_OVERSPEND
    ) {
      return;
    }
    const itemHash = (payment.blockchain_data as { item_hash?: string } | undefined)?.item_hash;
    if (!itemHash || typeof this.paymentRepository.findByHash !== 'function') return;

    const advance = await this.paymentRepository.findByHash(itemHash.toLowerCase());
    if (!advance?.id) return;

    const nextBlockchainData = { ...(advance.blockchain_data ?? {}) };
    delete nextBlockchainData.report_state;
    delete nextBlockchainData.reported_amount;
    await this.paymentRepository.update(advance.id, { blockchain_data: nextBlockchainData });
  }

  /**
   * Выполнить процессинг платежа
   */
  async executeIncomePayment(id: string, status: PaymentStatusEnum) {
    if (status !== PaymentStatusEnum.PAID) {
      this.logger.warn(`Платеж с ID ${id} имеет статус ${status}, пропускаем обработку`);
      return;
    }
    const payment = await this.paymentRepository.findById(id);
    if (!payment) {
      this.logger.error(`Платеж с ID ${id} не найден`);
      return;
    }
    if (
      payment.status === PaymentStatusEnum.PROCESSING ||
      !new PaymentDomainEntity(payment).canChangeStatus()
    ) {
      this.logger.warn(`Платеж с ID ${id} уже обработан или не может быть обработан (статус ${payment.status})`);
      return;
    }
    const processing = await this.paymentRepository.setPaymentStatusIf(
      id,
      PaymentStatusEnum.PROCESSING,
      payment.status
    );
    if (!processing) {
      this.logger.warn(`Платеж с ID ${id} уже заняла обработка другим вызовом`);
      return;
    }
    await this.processIncomingPayment(processing);
  }

  /**
   * Обработка входящих платежей
   */
  private async processIncomingPayment(payment: PaymentDomainInterface) {
    this.logger.log(`Обрабатываем входящий платеж ${payment.id}`);
    let returnAppliedOnChain = false;

    try {
      if (payment.type === PaymentTypeEnum.REGISTRATION) {
        await this.accountDomainPort.registerBlockchainAccount(payment.username);
        this.logger.log(`Новый пользователь зарегистрирован: ${payment.username}`);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
      } else if (payment.type === PaymentTypeEnum.DEPOSIT) {
        // Парсим quantity и форматируем для блокчейна с правильным precision
        const blockchainFormattedQuantity = QuantityUtils.formatQuantityForBlockchain(payment.quantity, payment.symbol);

        const completeIncomeData: CompleteIncomeDomainInterface = {
          coopname: payment.coopname,
          username: payment.username,
          quantity: blockchainFormattedQuantity,
          income_hash: payment.hash,
        };
        await this.gatewayBlockchainPort.completeIncome(completeIncomeData);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
        this.logger.log(`Пользователь ${payment.username} внес паевой взнос на сумму ${blockchainFormattedQuantity}`);
      } else if (payment.type === PaymentTypeEnum.EXPENSE_RETURN) {
        // Возврат неиспользованного аванса под отчёт (недорасход): пайщик отчитался
        // о факте меньше выданного аванса и вернул разницу на расчётный счёт.
        // Подтверждение приёма средств кассиром проводит on-chain
        // expense::returnexp (TRANSFER подотчёт → пул на сумму возврата), затем
        // expense::reportexp закрывает позицию на фактически потраченную часть.
        // Это НЕ паевой взнос — completeIncome здесь не вызывается (другая ledger2-
        // семантика). proposal_hash и item_hash — в blockchain_data.
        const bc = payment.blockchain_data as { proposal_hash?: string; item_hash?: string } | undefined;
        if (!bc?.proposal_hash || !bc?.item_hash) {
          throw DomainError.internal('GATEWAY_REFUND_PAYMENT_MISSING_HASH', { hash: payment.hash });
        }
        const returnAmount = QuantityUtils.formatQuantityForBlockchain(payment.quantity, payment.symbol);
        await this.expenseChassis.returnItem(payment.coopname, bc.proposal_hash, bc.item_hash, returnAmount);
        returnAppliedOnChain = true;
        await this.expenseChassis.reportItem(payment.coopname, bc.proposal_hash, bc.item_hash);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
        this.logger.log(`Возврат недорасхода ${payment.hash} (СЗ ${bc.proposal_hash}) проведён on-chain (returnexp + reportexp)`);
      }
    } catch (e: any) {
      if (payment.id) {
        await this.paymentRepository.update(payment.id, {
          status: PaymentStatusEnum.FAILED,
          message: e.message,
        });
      }
      if (!returnAppliedOnChain) {
        await this.resetAdvanceReportStateIfSettlement(payment);
      }
      this.logger.error(`Ошибка обработки входящего платежа: ${payment.id}, сообщение: ${e.message}`, e);
    }
  }

  /** Исход подтверждения возврата регистрации: отказ, легаси без объекта или ошибка. */
  private async handleRegistrationRefundFailure(payment: PaymentDomainInterface, e: any): Promise<void> {
    const message = e?.message ?? String(e);
    const outcomeNotFound = chainErrorCode(e) === 'GATEWAY_OUTCOME_NOT_FOUND'; // enum-literal: код отказа контракта gateway из текста ошибки цепи, перечисления кодов цепи нет
    if (!outcomeNotFound) {
      if (payment.id) {
        await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.FAILED, message });
      }
      this.logger.error(`Ошибка подтверждения возврата регистрации ${payment.hash}: ${message}`, e);
      return;
    }
    const resolution = await this.gatewayBlockchainPort.getOutcomeResolution(payment.coopname, payment.hash);
    if (resolution === 'declined') {
      if (payment.id) {
        await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.FAILED, message });
      }
      this.logger.error(`Возврат регистрации ${payment.hash} уже отклонён в цепи — подтверждение невозможно`, e);
      return;
    }
    // переходный период до 30.07.2026: on-chain объекта нет — старый путь
    if (payment.id) {
      await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
    }
    this.logger.warn(
      `Возврат регистрации ${payment.hash}: on-chain объект не найден (переходный период до 30.07.2026) — подтверждён off-chain без проводок`,
    );
  }

  /**
   * Обработка исходящих платежей
   */
  private async processOutgoingPayment(payment: PaymentDomainInterface) {
    this.logger.log(`Обрабатываем исходящий платеж ${payment.id}`);

    // Возврат вступительного/мин.паевого при отказе совета. Деньги пайщика стоят
    // на расчётах с пайщиком (счёт 76, w.reg.pend) с момента приёма платежа.
    // Подтверждение кассой проводит on-chain возврат: completeOutcome →
    // gateway::outcomplete → registrator::refundpay (обратная проводка Дт 76 / Кт 51,
    // сжигание w.reg.pend). outcome_hash = payment.hash = registration_hash —
    // on-chain исходящий объект создан declinereg через gateway::createoutpay.
    //
    // MIGRATION (снять условие после 30.07.2026): кандидаты, принятые ДО релиза
    // двухфазного учёта, on-chain исходящего объекта не имеют (declinereg для них
    // не звал createoutpay — не было баланса на w.reg.pend). Для них completeOutcome
    // падает «Объект возврата не существует» — это штатный старый путь: проводок
    // нет, возврат чисто off-chain, помечаем COMPLETED.
    if (payment.type === PaymentTypeEnum.REGISTRATION_REFUND) {
      try {
        const completeOutcomeData: CompleteOutcomeDomainInterface = {
          coopname: payment.coopname,
          outcome_hash: payment.hash,
        };
        await this.gatewayBlockchainPort.completeOutcome(completeOutcomeData);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
        this.logger.log(`Возврат регистрации ${payment.hash} подтверждён (проводка Дт 76 / Кт 51)`);
      } catch (e: any) {
        await this.handleRegistrationRefundFailure(payment, e);
      }
      return;
    }

    // Оплата позиции СЗ-расхода: подтверждение кассой проводит on-chain
    // expense::payexp (ledger2-проводка по механике позиции — аванс/оплата по
    // счёту). Реквизиты и назначение платежа в чейн не уходят — они живут
    // только в этом платеже и снимке шасси. proposal_hash — в blockchain_data
    // (hash платежа = item_hash, его одного payexp недостаточно).
    if (payment.type === PaymentTypeEnum.EXPENSE) {
      const proposalHash = (payment.blockchain_data as { proposal_hash?: string } | undefined)?.proposal_hash;
      try {
        if (!proposalHash) {
          throw DomainError.internal('GATEWAY_EXPENSE_PAYMENT_MISSING_HASH', { hash: payment.hash });
        }
        const actualAmount = QuantityUtils.formatQuantityForBlockchain(payment.quantity, payment.symbol);
        await this.expenseChassis.payItem(payment.coopname, proposalHash, payment.hash, actualAmount);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
        this.logger.log(`Оплата позиции расхода ${payment.hash} (СЗ ${proposalHash}) проведена on-chain (payexp)`);
      } catch (e: any) {
        const message = e?.message ?? String(e);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.FAILED, message });
        }
        this.logger.error(`Ошибка оплаты позиции расхода ${payment.hash}: ${message}`, e);
      }
      return;
    }

    // Доплата при перерасходе аванса под отчёт: пайщик отчитался о факте больше
    // выданного аванса, кооператив доплачивает разницу. Подтверждение выплаты
    // кассиром проводит on-chain expense::overspendexp (TRANSFER пул → подотчёт на
    // сумму доплаты), затем expense::reportexp закрывает позицию на полный факт.
    // proposal_hash и item_hash — в blockchain_data (hash платежа уникальный, не
    // равен item_hash, чтобы не пересекаться с платежом выдачи аванса).
    if (payment.type === PaymentTypeEnum.EXPENSE_OVERSPEND) {
      const bc = payment.blockchain_data as { proposal_hash?: string; item_hash?: string } | undefined;
      let overspendAppliedOnChain = false;
      try {
        if (!bc?.proposal_hash || !bc?.item_hash) {
          throw DomainError.internal('GATEWAY_SURCHARGE_PAYMENT_MISSING_HASH', { hash: payment.hash });
        }
        const overspendAmount = QuantityUtils.formatQuantityForBlockchain(payment.quantity, payment.symbol);
        await this.expenseChassis.overspendItem(payment.coopname, bc.proposal_hash, bc.item_hash, overspendAmount);
        overspendAppliedOnChain = true;
        await this.expenseChassis.reportItem(payment.coopname, bc.proposal_hash, bc.item_hash);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
        }
        this.logger.log(`Доплата перерасхода ${payment.hash} (СЗ ${bc.proposal_hash}) проведена on-chain (overspendexp + reportexp)`);
      } catch (e: any) {
        const message = e?.message ?? String(e);
        if (payment.id) {
          await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.FAILED, message });
        }
        if (!overspendAppliedOnChain) {
          await this.resetAdvanceReportStateIfSettlement(payment);
        }
        this.logger.error(`Ошибка доплаты перерасхода ${payment.hash}: ${message}`, e);
      }
      return;
    }

    try {
      const completeOutcomeData: CompleteOutcomeDomainInterface = {
        coopname: payment.coopname,
        outcome_hash: payment.hash,
      };

      await this.gatewayBlockchainPort.completeOutcome(completeOutcomeData);

      if (payment.id) {
        await this.paymentRepository.update(payment.id, { status: PaymentStatusEnum.COMPLETED });
      }

      this.logger.log(`Завершен исходящий платеж: ${payment.hash} для пользователя ${payment.username}`);
    } catch (e: any) {
      console.error(e);
      if (payment.id) {
        await this.paymentRepository.update(payment.id, {
          status: PaymentStatusEnum.FAILED,
          message: e.message,
        });
      }
      this.logger.error(`Ошибка обработки исходящего платежа: ${payment.id}, сообщение: ${e.message}`, e);
    }
  }

  /**
   * Создать регистрационный платеж
   */
  async createInitialPayment(data: CreateInitialPaymentInputDomainInterface): Promise<PaymentDomainEntity> {
    // Обновляем истекшие платежи перед созданием нового
    await this.paymentRepository.expireOutdatedPayments();

    // Получаем информацию о системе для извлечения сумм платежей
    const systemInfo = await this.systemDomainPort.getInfo();
    const cooperatorAccount = systemInfo.cooperator_account;

    // Получаем информацию об аккаунте пользователя для определения типа
    const userAccount = await this.accountDomainService.getAccount(data.username);

    if (!userAccount.private_account) {
      throw DomainError.internal('GATEWAY_ACCOUNT_TYPE_UNKNOWN', { username: data.username });
    }

    // Определяем сумму платежа на основе типа аккаунта
    let registrationAmount: string;
    if (userAccount.private_account.type === AccountType.organization) {
      registrationAmount = cooperatorAccount.org_registration;
    } else {
      // Для individual и entrepreneur используем обычную сумму registration
      registrationAmount = cooperatorAccount.registration;
    }

    // Парсим количество и символ из строки суммы
    const { amount, symbol } = QuantityUtils.parseQuantityString(registrationAmount);

    // Валидируем символ
    QuantityUtils.validateSymbol(symbol);

    // Регистрационный платёж одноразовый. Если у пайщика уже есть рег-платёж в
    // «живом» статусе (ожидает оплаты / в обработке / оплачен / принят) — возвращаем
    // его, а не создаём второй. Иначе при перезаходе/перезагрузке страницы оплаты в
    // момент приёма платежа findActivePendingPayment (только PENDING) промахивался —
    // первый платёж уже PAID/COMPLETED, и заводился платёж-дубль, который нельзя ни
    // принять (аккаунт уже зарегистрирован), ни осмысленно отклонить.
    // Новый ордер заводим только если прошлого нет либо он провалился/истёк/отменён
    // (легитимная повторная попытка, в т.ч. после resetRegistration).
    const lastRegistrationPayment = await this.paymentRepository.findLatestByUsernameAndType(
      data.username,
      PaymentTypeEnum.REGISTRATION
    );

    // Повторная подача после отказа совета: прошлый цикл закрыт возвратом —
    // REGISTRATION_REFUND свежее последнего вступительного платежа. Тогда старый
    // рег-платёж принадлежит ЗАВЕРШЁННОМУ циклу и переиспользовать его нельзя:
    // иначе вернули бы исполненный QR (COMPLETED ∈ reusableStatuses), а новый
    // платёж в реестре совета не появился бы. Заводим новый ордер. Детекция цикла
    // по дате — та же, что в account.interactor (getAccount / resetRegistration).
    const lastRegistrationRefund = await this.paymentRepository.findLatestByUsernameAndType(
      data.username,
      PaymentTypeEnum.REGISTRATION_REFUND
    );
    const supersededByRefund =
      !!lastRegistrationRefund &&
      !!lastRegistrationPayment &&
      new Date(lastRegistrationRefund.created_at).getTime() >=
        new Date(lastRegistrationPayment.created_at).getTime();

    const reusableStatuses = [
      PaymentStatusEnum.PENDING,
      PaymentStatusEnum.PROCESSING,
      PaymentStatusEnum.PAID,
      PaymentStatusEnum.COMPLETED,
    ];

    if (
      !supersededByRefund &&
      lastRegistrationPayment &&
      reusableStatuses.includes(lastRegistrationPayment.status)
    ) {
      this.logger.log(
        `Регистрационный платёж для ${data.username} уже существует (${lastRegistrationPayment.id}, статус ${lastRegistrationPayment.status}) — повторный ордер не создаём`
      );
      return new PaymentDomainEntity(lastRegistrationPayment, { isNewlyCreated: false });
    }

    // Получаем настройки для определения провайдера
    const settings = await this.systemDomainPort.getSettings();
    const provider = settings.provider_name;

    const secret = generateUniqueHash();
    const hash = generateUniqueHash();
    const now = new Date();
    const expiredAt = this.createPaymentExpirationDate(-1); // Бессрочный платеж для вступительных взносов

    const paymentData: PaymentDomainInterface = {
      id: '', // будет установлен в репозитории
      coopname: config.coopname,
      username: data.username,
      quantity: amount,
      symbol: symbol,
      secret,
      type: PaymentTypeEnum.REGISTRATION,
      direction: PaymentDirectionEnum.INCOMING,
      provider,
      status: PaymentStatusEnum.PENDING,
      memo: t('gateway.gatewayInteractor.entryAndMinShareMemo', { hashPrefix: hash.slice(0, 8), vatExemptNote: VAT_EXEMPT_NOTE }),
      payment_method_id: undefined,
      expired_at: expiredAt,
      created_at: now,
      updated_at: now,
      hash,
    };

    // Создаем платеж в базе данных
    const createdPayment = await this.paymentRepository.create(paymentData);

    if (!createdPayment.id) {
      throw DomainError.internal('GATEWAY_PAYMENT_CREATE_MISSING_ID');
    }

    // Получаем провайдер и создаем платежные детали
    const paymentProvider = this.providerPort.getProvider(provider);
    if (!paymentProvider) {
      throw DomainError.internal('GATEWAY_PROVIDER_NOT_FOUND', { provider });
    }

    try {
      const paymentDetails = await paymentProvider.createPayment(hash);

      // Обновляем платеж с деталями
      await this.paymentRepository.update(createdPayment.id, {
        payment_details: paymentDetails,
      });

      // Возвращаем обновленный платеж
      const updatedPayment = await this.paymentRepository.findById(createdPayment.id);
      if (!updatedPayment) {
        throw DomainError.internal('GATEWAY_UPDATED_PAYMENT_NOT_FOUND', { id: createdPayment.id });
      }
      return new PaymentDomainEntity(updatedPayment, { isNewlyCreated: true });
    } catch (error: any) {
      this.logger.error(`Ошибка при создании платежных деталей: ${error.message}`);
      // Если не удалось создать детали платежа, помечаем платеж как неудачный
      await this.paymentRepository.update(createdPayment.id, {
        status: PaymentStatusEnum.FAILED,
        message: t('gateway.gatewayInteractor.paymentCreationErrorMessage', { errorMessage: error.message }),
      });
      throw error;
    }
  }

  /**
   * Создать депозитный платеж
   */
  async createDeposit(data: CreateDepositPaymentInputDomainInterface): Promise<PaymentDomainEntity> {
    // Взнос — положительная сумма. До 25.09.2026 принимались 0 и −100 RUB, и в
    // реестре кассира появлялся ожидающий платёж на отрицательную сумму.
    if (!Number.isFinite(data.quantity) || data.quantity <= 0) {
      throw DomainError.badRequest('GATEWAY_DEPOSIT_AMOUNT_NOT_POSITIVE');
    }

    // Обновляем истекшие платежи перед созданием нового
    await this.paymentRepository.expireOutdatedPayments();

    // Валидируем символ перед созданием платежа
    QuantityUtils.validateSymbol(data.symbol);

    // Проверяем, нет ли уже активного платежа этого типа для пользователя с такой же суммой
    const existingPayment = await this.paymentRepository.findActivePendingPayment(
      data.username,
      PaymentTypeEnum.DEPOSIT,
      data.quantity,
      data.symbol
    );

    if (existingPayment) {
      this.logger.log(
        `Найден существующий активный депозитный платеж для пользователя ${data.username} на сумму ${data.quantity} ${data.symbol}`
      );
      return new PaymentDomainEntity(existingPayment, { isNewlyCreated: false });
    }

    // Получаем настройки для определения провайдера
    const settings = await this.systemDomainPort.getSettings();
    const provider = settings.provider_name;

    const secret = generateUniqueHash();
    const hash = generateUniqueHash();
    const now = new Date();
    // Неоплаченный взнос через трое суток истекает (сторож истечения переводит
    // его в «Истёк»): иначе передуманный взнос вечно висел бы у пайщика «в
    // работе». Кассир подтверждает и истёкший взнос, если деньги всё же пришли;
    // реквизиты пайщик находит в «Платежах» (решение владельца 05.11.2026).
    const expiredAt = new Date(now.getTime() + DEPOSIT_PAYMENT_TTL_DAYS * standDaySeconds() * 1000);

    const paymentData: PaymentDomainInterface = {
      id: '', // будет установлен в репозитории
      coopname: config.coopname,
      username: data.username,
      quantity: data.quantity,
      symbol: data.symbol,
      type: PaymentTypeEnum.DEPOSIT,
      direction: PaymentDirectionEnum.INCOMING,
      provider: provider,
      status: PaymentStatusEnum.PENDING,
      memo: t('gateway.gatewayInteractor.walletCppShareMemo', { hashPrefix: hash.slice(0, 8), vatExemptNote: VAT_EXEMPT_NOTE }),
      secret,
      payment_method_id: undefined,
      expired_at: expiredAt,
      created_at: now,
      updated_at: now,
      hash,
    };

    // Создаем платеж в базе данных
    const createdPayment = await this.paymentRepository.create(paymentData);

    if (!createdPayment.id) {
      throw DomainError.internal('GATEWAY_PAYMENT_CREATE_MISSING_ID');
    }

    // Получаем провайдер и создаем платежные детали
    const paymentProvider = this.providerPort.getProvider(provider);
    if (!paymentProvider) {
      throw DomainError.internal('GATEWAY_PROVIDER_NOT_FOUND', { provider });
    }

    try {
      const paymentDetails = await paymentProvider.createPayment(hash);

      // Обновляем платеж с деталями
      await this.paymentRepository.update(createdPayment.id, {
        payment_details: paymentDetails,
      });

      // Возвращаем обновленный платеж
      const updatedPayment = await this.paymentRepository.findById(createdPayment.id);
      if (!updatedPayment) {
        throw DomainError.internal('GATEWAY_UPDATED_PAYMENT_NOT_FOUND', { id: createdPayment.id });
      }
      return new PaymentDomainEntity(updatedPayment, { isNewlyCreated: true });
    } catch (error: any) {
      this.logger.error(`Ошибка при создании платежных деталей: ${error.message}`);
      // Если не удалось создать детали платежа, помечаем платеж как неудачный
      await this.paymentRepository.update(createdPayment.id, {
        status: PaymentStatusEnum.FAILED,
        message: t('gateway.gatewayInteractor.paymentCreationErrorMessage', { errorMessage: error.message }),
      });
      throw error;
    }
  }

  /**
   * Подготовить исходящий платеж (withdraw) к созданию: все валидации + сборка
   * записи, но БЕЗ записи в БД.
   *
   * Вынесено отдельно от персиста, чтобы вызывающий мог сначала провести
   * валидацию, затем выполнить on-chain транзакцию, и только при её успехе
   * зафиксировать платёж (см. WalletInteractor.createWithdraw). Иначе при
   * отклонении транзакции блокчейном (например, недостаточно L3-средств) в
   * разделе «Платежи» оставался бы фантомный исходящий платёж со статусом FAILED.
   */
  async prepareWithdraw(data: CreateWithdrawInputDomainInterface): Promise<PaymentDomainInterface> {
    // Обновляем истекшие платежи перед созданием нового
    await this.paymentRepository.expireOutdatedPayments();

    // Валидируем символ перед созданием платежа
    QuantityUtils.validateSymbol(data.symbol);

    // Хэш занят платежом или заявкой на выплату — повтор той же заявки, отказ.
    const existingPayment = await this.paymentRepository.findByHash(data.payment_hash);
    const existingRequest = await this.payoutRequests.find(data.payment_hash);

    if (existingPayment || existingRequest) {
      throw DomainError.conflict('GATEWAY_PAYMENT_HASH_DUPLICATE', { hash: data.payment_hash });
    }

    // Получаем настройки для определения провайдера
    const settings = await this.systemDomainPort.getSettings();
    const provider = settings.provider_name;

    const now = new Date();
    const expiredAt = this.createPaymentExpirationDate(-1); // Бессрочный платеж для исходящих платежей

    // Получаем данные платежного метода из generator repository
    let paymentDetails: PaymentDetailsDomainInterface;
    try {
      const paymentMethod = await this.paymentMethodRepository.get({
        username: data.username,
        method_id: data.method_id,
      });

      // Формируем payment_details на основе данных платежного метода
      paymentDetails = {
        data: paymentMethod.data,
        // Для исходящих платежей комиссия обычно не применяется
        amount_plus_fee: data.quantity.toString(),
        amount_without_fee: data.quantity.toString(),
        fee_amount: '0',
        fee_percent: 0,
        fact_fee_percent: 0,
        tolerance_percent: 0,
      };
    } catch (error: any) {
      throw DomainError.badRequest('GATEWAY_PAYMENT_METHOD_NOT_FOUND', { methodId: data.method_id, username: data.username });
    }

    const paymentData: PaymentDomainInterface = {
      id: '', // будет установлен в репозитории
      coopname: data.coopname,
      username: data.username,
      quantity: data.quantity,
      symbol: data.symbol,
      type: PaymentTypeEnum.WITHDRAWAL,
      direction: PaymentDirectionEnum.OUTGOING,
      provider: provider,
      // Черновик платежа: при подаче он сохраняется заявкой на выплату, платёж
      // кассиру «ожидает» создаёт решение совета (wallet::authwthd).
      status: PaymentStatusEnum.PENDING,
      memo: t('gateway.gatewayInteractor.shareRefundMemo', { hashPrefix: data.payment_hash.slice(0, 8), vatExemptNote: VAT_EXEMPT_NOTE }),
      secret: generateUniqueHash(),
      payment_method_id: data.method_id,
      payment_details: paymentDetails,
      expired_at: expiredAt,
      created_at: now,
      updated_at: now,
      hash: data.payment_hash, // Используем переданный payment_hash
    };

    return paymentData;
  }

  /**
   * Сохранить ранее подготовленный возврат паевого взноса заявкой на выплату.
   * Вызывается только после успешной заявки в цепи. Платёж кассиру создаст
   * решение совета (WithdrawAuthorizationListener → PayoutRequestService.release).
   */
  async persistWithdraw(paymentData: PaymentDomainInterface): Promise<void> {
    await this.payoutRequests.register(paymentData);
    this.logger.log(
      `Заявка на возврат ${paymentData.hash} для ${paymentData.username} на ${paymentData.quantity} ${paymentData.symbol} (реквизиты ${paymentData.payment_method_id}) ждёт решения совета`
    );
  }

  /**
   * Story 598-17 / AR35: создать системный исходящий платёж без
   * пользовательского `statement` и без `method_id`. Источник
   * авторизации — extension, идентифицируется через `related_extension`.
   *
   * Идемпотентность: при повторном вызове с тем же `payment_hash`
   * возвращается существующая запись.
   */
  async createSystemOutgoingPayment(
    data: CreateSystemOutgoingPaymentInputDomainInterface
  ): Promise<PaymentDomainEntity> {
    // Выплата по решению совета заводится заявкой (registerSystemPayoutRequest):
    // платежа кассиру до решения совета быть не должно.
    if (data.status === PaymentStatusEnum.AWAITING_AUTHORIZATION) {
      throw DomainError.conflict('GATEWAY_PAYOUT_BEFORE_COUNCIL_FORBIDDEN', { hash: data.payment_hash });
    }
    await this.paymentRepository.expireOutdatedPayments();
    QuantityUtils.validateSymbol(data.symbol);

    const existingPayment = await this.paymentRepository.findByHash(data.payment_hash);
    if (existingPayment) {
      this.logger.log(
        `createSystemOutgoingPayment: hash ${data.payment_hash} уже существует, возвращаем существующий ID=${existingPayment.id}`
      );
      return new PaymentDomainEntity(existingPayment);
    }

    const paymentData = await this.buildSystemOutgoingPayment(data);
    const created = await this.paymentRepository.create(paymentData);
    if (!created.id) {
      throw DomainError.internal('GATEWAY_SYSTEM_PAYMENT_CREATE_MISSING_ID');
    }

    this.logger.log(
      `Создан системный исходящий платёж: id=${created.id} extension=${data.related_extension} entity=${data.related_entity_id} amount=${data.quantity} ${data.symbol}`
    );

    return new PaymentDomainEntity(created);
  }

  /**
   * Заявка на системную выплату расширения, которую решает совет (материальная
   * помощь и т.п.): сохраняются сумма и реквизиты, платёж кассиру создаст
   * решение совета через порт (`releasePayoutRequest`).
   */
  async registerSystemPayoutRequest(data: CreateSystemOutgoingPaymentInputDomainInterface): Promise<PayoutRequestDomainInterface> {
    QuantityUtils.validateSymbol(data.symbol);
    const draft = await this.buildSystemOutgoingPayment({ ...data, status: PaymentStatusEnum.PENDING });
    return this.payoutRequests.register(draft);
  }

  /** Совет разрешил выплату: платёж кассиру из заявки (повтор события второго не создаёт). */
  async releasePayoutRequest(hash: string): Promise<PaymentDomainInterface | null> {
    return this.payoutRequests.release(hash);
  }

  /** Совет отказал: заявка закрывается, а ранее заведённый платёж отменяется по общим правилам. */
  async declinePayoutRequest(hash: string): Promise<void> {
    const key = hash.toLowerCase();
    const existing = await this.paymentRepository.findByHash(key);
    if (
      existing?.id &&
      existing.status !== PaymentStatusEnum.COMPLETED &&
      existing.status !== PaymentStatusEnum.CANCELLED &&
      existing.status !== PaymentStatusEnum.REFUNDED
    ) {
      await this.setPaymentStatus(
        { id: existing.id, status: PaymentStatusEnum.CANCELLED },
        { allowAwaitingAuthorization: true }
      );
    }
    await this.payoutRequests.decline(key);
  }

  /** Подача в цепь не удалась: заявка снимается. */
  async dropPayoutRequest(hash: string): Promise<void> {
    return this.payoutRequests.drop(hash);
  }

  async getPayoutRequest(hash: string): Promise<PayoutRequestDomainInterface | null> {
    return this.payoutRequests.find(hash);
  }

  /** Исходящий системный платёж расширения из входа порта — общий для платежа и заявки. */
  private async buildSystemOutgoingPayment(
    data: CreateSystemOutgoingPaymentInputDomainInterface
  ): Promise<PaymentDomainInterface> {
    const settings = await this.systemDomainPort.getSettings();
    const provider = settings.provider_name;
    const now = new Date();

    const paymentDetails: PaymentDetailsDomainInterface = data.payment_details ?? {
      data: { related_extension: data.related_extension, related_entity_id: data.related_entity_id },
      amount_plus_fee: data.quantity.toString(),
      amount_without_fee: data.quantity.toString(),
      fee_amount: '0',
      fee_percent: 0,
      fact_fee_percent: 0,
      tolerance_percent: 0,
    };

    return {
      id: '',
      coopname: data.coopname,
      username: data.username,
      quantity: data.quantity,
      symbol: data.symbol,
      // Системная выплата расширения — по умолчанию «оплата» (обычная покупка,
      // например по акту приёма-передачи); extension может передать другой
      // тип (например AID — материальная помощь), НЕ возврат паевого взноса:
      // разная правовая природа и разное отображение в реестре кассира.
      type: data.type ?? PaymentTypeEnum.PAYMENT,
      direction: PaymentDirectionEnum.OUTGOING,
      provider,
      status: data.status ?? PaymentStatusEnum.PENDING,
      memo: data.memo,
      secret: generateUniqueHash(),
      payment_method_id: data.payment_method_id,
      payment_details: paymentDetails,
      expired_at: this.createPaymentExpirationDate(-1),
      created_at: now,
      updated_at: now,
      hash: data.payment_hash,
      related_extension: data.related_extension,
      related_entity_id: data.related_entity_id,
    };
  }

  /**
   * Обновить все истекшие платежи в статус EXPIRED
   * Может вызываться периодически или по требованию
   * @returns количество обновленных платежей
   */
  async expireOutdatedPayments(): Promise<number> {
    try {
      const expiredCount = await this.paymentRepository.expireOutdatedPayments();
      if (expiredCount > 0) {
        this.logger.log(`Истекло ${expiredCount} платежей (переведены в статус EXPIRED)`);
      }
      return expiredCount;
    } catch (error: any) {
      this.logger.error(`Ошибка при истечении платежей: ${error.message}`, error);
      return 0;
    }
  }
}
