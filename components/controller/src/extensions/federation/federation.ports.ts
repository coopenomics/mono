/**
 * Порты контура, которые запрашивает встроенное приложение «Федерация» (`federation`).
 *
 * Capability-заявка (ADR-16): расширение не импортирует `~/...` контроллера,
 * все обращения к ядру идут через порты `@coopenomics/innercoop`.
 */
import {
  CHAIN_CHANGES_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  DOCUMENT_DECLARATION_PORT,
  LOGGER_PORT,
  ROLE_ASSIGNMENTS_PORT,
} from '@coopenomics/innercoop';

export const federationPorts = {
  required: [
    DESKTOP_GRANTS_REGISTRY_PORT,
    DOCUMENT_DECLARATION_PORT,
    LOGGER_PORT,
    ROLE_ASSIGNMENTS_PORT,
  ],
  optional: [
    CHAIN_CHANGES_PORT,
  ],
};
