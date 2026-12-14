import {
  ACCOUNT_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  LOGGER_PORT,
  REALTIME_CHANNEL_PORT,
  SECRET_CIPHER_PORT,
} from '@coopenomics/innercoop';

export interface IAiPlaybook {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly instructions: string;
}

export const AI_PLAYBOOKS_TOKEN = Symbol('AI_PLAYBOOKS_TOKEN');

export const aiAssistantPorts = {
  required: [
    ACCOUNT_PORT,
    DESKTOP_GRANTS_REGISTRY_PORT,
    LOGGER_PORT,
    REALTIME_CHANNEL_PORT,
    SECRET_CIPHER_PORT,
  ],
  optional: [],
};
