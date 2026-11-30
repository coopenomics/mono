import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  PARTICIPANT_PROFILE_UPDATED_EVENT,
  PARTICIPANT_REGISTERED_EVENT,
  ROLE_ASSIGNMENT_CHANGED_EVENT,
  type InnerParticipantProfileUpdatedEvent,
  type InnerParticipantRegisteredEvent,
  type RoleAssignmentChangedEvent,
} from '@coopenomics/innercoop';
import { AppsBusOutboxService } from './apps-bus-outbox.service';
import { AppsBusTopic } from './apps-bus.types';

/**
 * События ядра, открытые приложениям каталога в теме `core`. Перечень
 * сознательный, как у портов: событие вносится отдельным решением.
 */
export const APPS_BUS_CORE_EVENTS: readonly string[] = [
  PARTICIPANT_REGISTERED_EVENT,
  PARTICIPANT_PROFILE_UPDATED_EVENT,
  ROLE_ASSIGNMENT_CHANGED_EVENT,
];

/**
 * События ядра для приложений каталога.
 *
 * В шину идёт «тонкое» событие: что произошло и с кем, без личных данных.
 * Дату рождения, ФИО и прочее приложение читает портом ядра, который
 * председатель разрешил в согласии, — тема шины открыта шире, чем порт.
 */
@Injectable()
export class AppsBusCoreEventsService {
  private readonly logger = new Logger(AppsBusCoreEventsService.name);

  constructor(private readonly outbox: AppsBusOutboxService) {}

  @OnEvent(PARTICIPANT_REGISTERED_EVENT)
  async onRegistered(event: InnerParticipantRegisteredEvent): Promise<void> {
    await this.publish(PARTICIPANT_REGISTERED_EVENT, event.username, {
      username: event.username,
      account_type: event.account_type,
      braname: event.braname ?? null,
    });
  }

  @OnEvent(PARTICIPANT_PROFILE_UPDATED_EVENT)
  async onProfileUpdated(event: InnerParticipantProfileUpdatedEvent): Promise<void> {
    // Дата рождения в шину не идёт: её отдаёт порт учётных записей.
    await this.publish(PARTICIPANT_PROFILE_UPDATED_EVENT, event.username, {
      username: event.username,
      account_type: event.account_type,
    });
  }

  @OnEvent(ROLE_ASSIGNMENT_CHANGED_EVENT)
  async onRoleAssignmentChanged(event: RoleAssignmentChangedEvent): Promise<void> {
    await this.publish(ROLE_ASSIGNMENT_CHANGED_EVENT, event.username, {
      username: event.username,
      extensionName: event.extensionName,
      role: event.role,
    });
  }

  private async publish(type: string, subject: string, data: Record<string, unknown>): Promise<void> {
    try {
      await this.outbox.emit({ topic: AppsBusTopic.CORE, eventId: `core:${type}:${randomUUID()}`, type, subject, data });
    } catch (error: unknown) {
      // Сбой шины не должен ронять операцию ядра, которая объявила событие.
      this.logger.error(`Событие ядра ${type} не записано в шину приложений: ${(error as Error).message}`);
    }
  }
}
