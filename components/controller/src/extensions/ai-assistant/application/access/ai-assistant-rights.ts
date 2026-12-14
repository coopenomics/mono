import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  desktopGrantsOf,
  memberRolesOf,
  type AppRights,
  type MemberRole,
  type RightsCaller,
  type RightsTable,
} from '@coopenomics/extension-kit';
import { DESKTOP_GRANTS_REGISTRY_PORT, type IDesktopGrantsRegistryPort } from '@coopenomics/innercoop';
import { AI_ASSISTANT_EXTENSION_NAME } from '../../ai-assistant.config';

export type AiAssistantRole = MemberRole;

/**
 * Права расширения «Персональный помощник v1» (@ai):
 * - `AiAssistant:use` — доступно авторизованным пайщикам и совету; точный допуск
 *   проверяется в AiQuotaService по групповым и персональным правилам расширения.
 * - `AiAssistant:admin` — настройка провайдера, квот и просмотр аналитики (только председатель).
 */
export const aiAssistantRightsTable: RightsTable<AiAssistantRole, never> = {
  participant: [{ when: [], rights: { AiAssistant: ['use'] } }],
  council: [{ when: [], rights: { AiAssistant: ['use'] } }],
  chairman: [{ when: [], rights: { AiAssistant: ['use', 'admin'] } }],
};

@Injectable()
export class AiAssistantRights implements AppRights<AiAssistantRole, never>, OnModuleInit {
  readonly table = aiAssistantRightsTable;

  constructor(
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT)
    private readonly desktopGrants: IDesktopGrantsRegistryPort
  ) {}

  roles(caller: RightsCaller): AiAssistantRole[] {
    return memberRolesOf(caller);
  }

  onModuleInit(): void {
    this.desktopGrants.register(AI_ASSISTANT_EXTENSION_NAME, (caller) =>
      desktopGrantsOf(this.table, this.roles(caller), [])
    );
  }
}
