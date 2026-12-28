import { Injectable, Inject, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { LOGGER_PORT, type ILoggerPort, ACCOUNT_PORT, type IAccountPort, NOTIFICATION_PORT, INotificationPort,
  type InnerChainActionRecord,
} from '@coopenomics/innercoop';
import { DomainToBlockchainUtils, platformSettings } from '@coopenomics/extension-kit';
import { Workflows } from '@coopenomics/notifications';
import { SovietContract } from 'cooptypes';
import { ApprovalRepository, APPROVAL_REPOSITORY } from '../../domain/repositories/approval.repository';
import { ApprovalStatus } from '../../domain';
import { t } from '../../i18n';

/**
 * Сервис для отправки уведомлений об ответах на запросы одобрения
 *
 * Подписывается на действия soviet::confirmapprv и soviet::declineapprv
 * и отправляет уведомления авторам запросов об одобрении или отклонении
 */
@Injectable()
export class ApprovalResponseNotificationService implements OnModuleInit {
  constructor(
    @Inject(NOTIFICATION_PORT)
    private readonly notificationPort: INotificationPort,
    @Inject(ACCOUNT_PORT)
    private readonly accountPort: IAccountPort,
    @Inject(APPROVAL_REPOSITORY)
    private readonly approvalRepository: ApprovalRepository,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(ApprovalResponseNotificationService.name);
  }

  async onModuleInit() {
    this.logger.log('ApprovalResponseNotificationService инициализирован');
  }

  /**
   * Обработчик действия soviet::confirmapprv (подтверждение одобрения)
   * Отправляет уведомление автору запроса об одобрении
   */
  @OnEvent(`action::${SovietContract.contractName.production}::${SovietContract.Actions.Approves.ConfirmApprove.actionName}`)
  async handleConfirmApprove(actionData: InnerChainActionRecord): Promise<void> {
    try {
      const action = actionData.data as SovietContract.Actions.Approves.ConfirmApprove.IConfirmApprove;

      // Проверяем что это наш кооператив
      if (action.coopname !== platformSettings().coopname) {
        return;
      }

      this.logger.debug(`Обработка подтверждения одобрения для хеша: ${action.approval_hash}`);

      // Если подтверждение прошло в обход ApprovalService (например, через робота совета),
      // фиксируем статус APPROVED и подписанный документ в локальной таблице одобрений.
      const existing = await this.approvalRepository.findByApprovalHash(action.approval_hash);
      if (existing && existing.status === ApprovalStatus.PENDING) {
        const approvedDoc = action.approved_document
          ? DomainToBlockchainUtils.convertChainDocumentToDomainFormat(action.approved_document as any)
          : undefined;
        existing.approve(approvedDoc as any);
        await this.approvalRepository.save(existing);
      }

      await this.sendApprovalResponseNotification(action.approval_hash, 'approved');
    } catch (error: any) {
      this.logger.error(`Ошибка при обработке подтверждения одобрения: ${error.message}`, error.stack);
    }
  }

  /**
   * Обработчик действия soviet::declineapprv (отклонение одобрения)
   * Отправляет уведомление автору запроса об отклонении
   */
  @OnEvent(`action::${SovietContract.contractName.production}::${SovietContract.Actions.Approves.DeclineApprove.actionName}`)
  async handleDeclineApprove(actionData: InnerChainActionRecord): Promise<void> {
    try {
      const action = actionData.data as SovietContract.Actions.Approves.DeclineApprove.IDeclineApprove;

      // Проверяем что это наш кооператив
      if (action.coopname !== platformSettings().coopname) {
        return;
      }

      this.logger.debug(`Обработка отклонения одобрения для хеша: ${action.approval_hash}`);

      const existing = await this.approvalRepository.findByApprovalHash(action.approval_hash);
      if (existing && existing.status === ApprovalStatus.PENDING) {
        existing.decline();
        await this.approvalRepository.save(existing);
      }

      await this.sendApprovalResponseNotification(action.approval_hash, 'declined');
    } catch (error: any) {
      this.logger.error(`Ошибка при обработке отклонения одобрения: ${error.message}`, error.stack);
    }
  }

  /**
   * Отправляет уведомление об ответе на запрос одобрения
   */
  private async sendApprovalResponseNotification(approvalHash: string, status: 'approved' | 'declined'): Promise<void> {
    // Получаем данные одобрения из репозитория
    const approval = await this.approvalRepository.findByApprovalHash(approvalHash);

    if (!approval) {
      this.logger.warn(`Одобрение с хешем ${approvalHash} не найдено`);
      return;
    }

    // Получаем официальное наименование кооператива (без подстановки технического coopname)
    const coopShortName = await this.resolveCoopShortName(platformSettings().coopname);

    const authorUsername = approval.username;

    try {
      // Получаем аккаунт автора запроса
      const authorAccount = await this.accountPort.getAccount(authorUsername);
      const authorEmail = authorAccount.provider_account?.email;
      const authorSubscriberId = authorAccount.provider_account?.subscriber_id?.trim();

      if (!authorSubscriberId) {
        this.logger.warn(`subscriber_id автора запроса ${authorUsername} не найден`);
        return;
      }

      if (!authorEmail) {
        this.logger.warn(`Email автора запроса ${authorUsername} не найден`);
        return;
      }

      // Получаем отображаемое имя автора
      const authorName = await this.accountPort.getDisplayName(authorUsername);

      // Предмет запроса для текста уведомления — заголовок документа одобрения.
      // WHY: раньше в тексте фигурировал approval_hash — пользователю он ничего
      // не сообщает, а 64 символа без пробелов ломают вёрстку in-app/push.
      const requestTitle = approval.document?.meta?.title?.trim() || t('chairman.approvalResponseNotification.defaultTitle');

      // Формируем данные для workflow
      const payload: Workflows.ApprovalResponse.IPayload = {
        userName: authorName,
        approvalStatus: status,
        approvalStatusText: status === ApprovalStatus.APPROVED ? t('chairman.approvalResponseNotification.status.approved') : t('chairman.approvalResponseNotification.status.declined'),
        requestTitle,
        approvalId: approvalHash,
        coopname: platformSettings().coopname,
        coopShortName,
        approvalUrl: `${platformSettings().frontendUrl}`,
      };

      // Отправляем уведомление через Центр уведомлений
      await this.notificationPort.notify({
        coopname: platformSettings().coopname,
        workflowId: Workflows.ApprovalResponse.id,
        to: {
          subscriberId: authorSubscriberId,
          email: authorEmail,
          username: authorUsername,
        },
        payload,
      });
      this.logger.log(
        `Уведомление отправлено автору ${authorUsername} об ${
          status === 'approved' ? 'одобрении' : 'отклонении'
        } запроса ${approvalHash}`
      );
    } catch (error: any) {
      this.logger.error(`Ошибка при отправке уведомления об ответе на одобрение: ${error.message}`, error.stack);
    }
  }

  private async resolveCoopShortName(coopname: string): Promise<string> {
    const coop = await this.accountPort.getAccount(coopname).catch(() => null);
    const org = coop?.private_account?.organization_data;
    const raw = (org?.short_name || org?.full_name || '').trim();
    return raw && raw.toLowerCase() !== coopname.toLowerCase() ? raw : '';
  }
}
