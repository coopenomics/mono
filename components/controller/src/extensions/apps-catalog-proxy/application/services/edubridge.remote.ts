import { Inject, Injectable, Optional } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import {
  CHAIRMAN_APPROVALS_PORT,
  DECISION_DECLINE_REASON_PORT,
  PAYMENT_PORT,
  ROLE_ASSIGNMENTS_PORT,
  WALLET_WITHDRAW_PORT,
  type IChairmanApprovalsPort,
  type IDecisionDeclineReasonPort,
  type IPaymentPort,
  type IRoleAssignmentsPort,
  type IWalletWithdrawPort,
} from '@coopenomics/innercoop';
import { EXTENSION_ROW_BY_PACKAGE } from './marketplace.remote';

/**
 * Порты ядра для «Стола образования» в своём контейнере (487-44).
 *
 * Закреплены за пакетом `@voskhod/edubridge`: назначаемые роли, возврат
 * паевого взноса преподавателя из кошелька, чтение состояния платежей,
 * одобрения председателя и причина отклонения решения совета.
 */
export const EDUBRIDGE_REMOTE_PORTS = {
  /** Назначаемые роли приложения: роли пайщика и список держателей роли. */
  roleAssignments: ['rolesOf', 'holdersOf'],
  /** Возврат паевого взноса из кошелька программы (заявка и платёж в ядре). */
  walletWithdraw: ['createWithdraw'],
  /** Состояние платежа и заявки на выплату шлюза по хэшу. */
  payment: ['findByHash', 'findPayoutRequestByHash'],
  /** Одобрения председателя по документам программы. */
  chairmanApprovals: ['list'],
  /** Пояснение председателя к отклонению решения совета. */
  decisionDeclineReason: ['getDeclineReason'],
} as const;

export type EdubridgeRemotePortName = keyof typeof EDUBRIDGE_REMOTE_PORTS;

/** Пакеты, которым ядро отвечает на порты «Стола образования». */
export const EDUBRIDGE_REMOTE_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/edubridge']);

export function isEdubridgeRemotePort(port: string): port is EdubridgeRemotePortName {
  return Object.prototype.hasOwnProperty.call(EDUBRIDGE_REMOTE_PORTS, port);
}

/** Назначаемые роли: пакет читает только своё расширение. */
function roleAssignmentsTarget(roleAssignments: IRoleAssignmentsPort, packageId: string) {
  const expected = EXTENSION_ROW_BY_PACKAGE[packageId];
  const own = (extensionName: unknown): string => {
    if (!expected || extensionName !== expected) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_EXTENSION_ROW_FORBIDDEN', { extension: String(extensionName) });
    }
    return expected;
  };
  return {
    rolesOf: (extensionName: unknown, username: string) => roleAssignments.rolesOf(own(extensionName), username),
    holdersOf: (extensionName: unknown, role: string) => roleAssignments.holdersOf(own(extensionName), role),
  };
}

@Injectable()
export class EdubridgeRemote {
  private readonly targets: Record<Exclude<EdubridgeRemotePortName, 'roleAssignments'>, object>;

  constructor(
    @Inject(ROLE_ASSIGNMENTS_PORT) private readonly roleAssignments: IRoleAssignmentsPort,
    @Inject(WALLET_WITHDRAW_PORT) walletWithdraw: IWalletWithdrawPort,
    @Inject(PAYMENT_PORT) payment: IPaymentPort,
    @Optional() @Inject(CHAIRMAN_APPROVALS_PORT) chairmanApprovals: IChairmanApprovalsPort | null = null,
    @Optional() @Inject(DECISION_DECLINE_REASON_PORT) decisionDeclineReason: IDecisionDeclineReasonPort | null = null,
  ) {
    this.targets = {
      walletWithdraw,
      payment,
      chairmanApprovals: chairmanApprovals ?? { list: async () => [] },
      decisionDeclineReason: decisionDeclineReason ?? { getDeclineReason: async () => null },
    };
  }

  async call(packageId: string, port: EdubridgeRemotePortName, method: string, args: unknown[]): Promise<unknown> {
    if (port === 'roleAssignments') {
      if (!EXTENSION_ROW_BY_PACKAGE[packageId]) {
        throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY', { package_id: packageId, port });
      }
      const target = roleAssignmentsTarget(this.roleAssignments, packageId) as Record<string, (...a: unknown[]) => unknown>;
      return target[method](...args);
    }
    if (!EDUBRIDGE_REMOTE_PACKAGES.has(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY', { package_id: packageId, port });
    }
    const target = this.targets[port] as Record<string, (...a: unknown[]) => unknown>;
    return target[method](...args);
  }
}
