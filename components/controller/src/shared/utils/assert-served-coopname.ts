import { DomainError } from '@coopenomics/extension-kit';
import config from '~/config/config';

/**
 * Узел обслуживает только свой кооператив (config.coopname).
 * Чужое имя кооператива во входе отклоняется до чтения цепи и базы.
 */
export function assertServedCoopname(coopname: string, code: string): void {
  if (coopname !== config.coopname) {
    throw DomainError.forbidden(code);
  }
}
