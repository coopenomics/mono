import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  CAPITAL_PROJECT_CREATED_EVENT,
  CHATCOOP_CAPITAL_PROJECT_ROOM_ENSURE_MEMBER_EVENT,
  ONBOARDING_COMPLETED_EVENT,
  PARTICIPANT_PROFILE_UPDATED_EVENT,
  PARTICIPANT_REGISTERED_EVENT,
  ROLE_ASSIGNMENT_CHANGED_EVENT,
  type ICapitalProjectCreatedPayload,
  type IChatCoopCapitalProjectRoomEnsureMemberPayload,
  type InnerOnboardingCompletedPayload,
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
  // Комнаты проектов Благороста для «Стола связи» в приложении (02.12.2026, 487-42).
  CAPITAL_PROJECT_CREATED_EVENT,
  CHATCOOP_CAPITAL_PROJECT_ROOM_ENSURE_MEMBER_EVENT,
  // Совет прошёл все шаги подключения расширения — «Стол заказов» в приложении
  // отмечает согласие кооператива, как расширение после перезапуска (03.12.2026, 487-46).
  ONBOARDING_COMPLETED_EVENT,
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

  /** Проект Благороста создан: приложению «Стола связи» — завести комнату проекта. */
  @OnEvent(CAPITAL_PROJECT_CREATED_EVENT)
  async onCapitalProjectCreated(event: ICapitalProjectCreatedPayload): Promise<void> {
    await this.publish(CAPITAL_PROJECT_CREATED_EVENT, event.project_hash, {
      project_hash: event.project_hash,
      title: event.title,
    });
  }

  /** Пайщик допущен к проекту и комната есть: приложению — добавить его в комнату. */
  @OnEvent(CHATCOOP_CAPITAL_PROJECT_ROOM_ENSURE_MEMBER_EVENT)
  async onCapitalProjectRoomEnsureMember(event: IChatCoopCapitalProjectRoomEnsureMemberPayload): Promise<void> {
    await this.publish(CHATCOOP_CAPITAL_PROJECT_ROOM_ENSURE_MEMBER_EVENT, event.username, {
      username: event.username,
      matrix_room_id: event.matrix_room_id,
    });
  }

  /** Совет прошёл все шаги подключения: приложению-наследнику — отметить согласие кооператива. */
  @OnEvent(ONBOARDING_COMPLETED_EVENT)
  async onOnboardingCompleted(event: InnerOnboardingCompletedPayload): Promise<void> {
    await this.publish(ONBOARDING_COMPLETED_EVENT, event.extension_name, { extension_name: event.extension_name });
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
