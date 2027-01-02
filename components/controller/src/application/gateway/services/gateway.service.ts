import { Injectable, Inject } from '@nestjs/common';
import { GatewayInteractorPort, GATEWAY_INTERACTOR_PORT } from '~/domain/wallet/ports/gateway-interactor.port';
import {
  UserCertificateDomainPort,
  USER_CERTIFICATE_DOMAIN_PORT,
} from '~/domain/user/ports/user-certificate-domain.port';
import { PaymentNotificationService } from './payment-notification.service';
import type { GatewayPaymentDTO } from '../dto/gateway-payment.dto';
import type { PaginationInputDTO, PaginationResult } from '@coopenomics/extension-kit';
import type { SetPaymentStatusInputDTO } from '../dto/set-payment-status-input.dto';
import type { PaymentFiltersDomainInterface } from '~/domain/gateway/interfaces/payment-filters-domain.interface';
import { PaymentStatusEnum } from '~/domain/gateway/enums/payment-status.enum';

@Injectable()
export class GatewayService {
  constructor(
    @Inject(GATEWAY_INTERACTOR_PORT)
    private readonly gatewayInteractorPort: GatewayInteractorPort,
    @Inject(USER_CERTIFICATE_DOMAIN_PORT)
    private readonly userCertificateDomainPort: UserCertificateDomainPort,
    private readonly paymentNotificationService: PaymentNotificationService
  ) {}

  /**
   * Получить платежи с фильтрацией (универсальный метод)
   */
  async getPayments(
    filters: PaymentFiltersDomainInterface = {},
    options: PaginationInputDTO = { page: 1, limit: 10, sortOrder: 'DESC' }
  ): Promise<PaginationResult<GatewayPaymentDTO>> {
    // Приводим внешние фильтры к внутренним (без secret)
    const result = await this.gatewayInteractorPort.getPayments(filters, options);

    // Обогащаем каждый элемент сертификатом пользователя
    const enrichedItems = await Promise.all(
      result.items.map(async (item) => {
        const usernameCertificate = await this.userCertificateDomainPort.getCertificateByUsername(item.username);
        return item.toDTO(usernameCertificate);
      })
    );

    return {
      items: enrichedItems,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
    };
  }

  /**
   * Установить статус платежа
   */
  async setPaymentStatus(data: SetPaymentStatusInputDTO): Promise<GatewayPaymentDTO> {
    const result = await this.gatewayInteractorPort.setPaymentStatus(data);

    // Уведомление о подтверждении оплаты не шлём, если проводка в цепи не прошла
    // или платёж уже обрабатывает другой вызов (повтор не дублирует сообщение).
    const notifyStatus =
      data.status === PaymentStatusEnum.PAID &&
      (result.status === PaymentStatusEnum.FAILED || result.status === PaymentStatusEnum.PROCESSING)
        ? undefined
        : data.status;
    if (notifyStatus) {
      await this.paymentNotificationService.notifyPaymentStatus(result, notifyStatus);
    }

    const usernameCertificate = await this.userCertificateDomainPort.getCertificateByUsername(result.username);
    return result.toDTO(usernameCertificate);
  }
}
