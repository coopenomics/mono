/**
 * Порты контура, которые запрашивает расширение «Робот Сбер-платежей» (`sberpoll`).
 *
 * Capability-заявка (ADR-16): расширение не импортирует `~/...` контроллера,
 * все взаимодействия с ядром идут через порты `@coopenomics/innercoop`.
 */
import {
  CHAIN_CHANGES_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  LOGGER_PORT,
  MESSAGE_CHANNEL_PORT,
  ORGANIZATION_PORT,
  PAYMENT_METHOD_PORT,
  PAYMENT_NOTICE_LOG_PORT,
  PAYMENT_POLLING_STATE_PORT,
  PAYMENT_PORT,
  PAYMENT_PROVIDER_REGISTRY_PORT,
  ROLE_ASSIGNMENTS_PORT,
  SECRET_CIPHER_PORT,
} from '@coopenomics/innercoop';

export const sberpollPorts = {
  required: [
    DESKTOP_GRANTS_REGISTRY_PORT,
    LOGGER_PORT,
    MESSAGE_CHANNEL_PORT,
    ORGANIZATION_PORT,
    PAYMENT_METHOD_PORT,
    PAYMENT_NOTICE_LOG_PORT,
    PAYMENT_POLLING_STATE_PORT,
    PAYMENT_PORT,
    PAYMENT_PROVIDER_REGISTRY_PORT,
    ROLE_ASSIGNMENTS_PORT,
    SECRET_CIPHER_PORT,
  ],
  optional: [
    CHAIN_CHANGES_PORT,
  ],
};
