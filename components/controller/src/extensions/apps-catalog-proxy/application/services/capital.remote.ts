import { Inject, Injectable, Optional } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import {
  CANDIDATE_PORT,
  CHAIN_DELTA_WAIT_PORT,
  DECISION_TRACKING_PORT,
  FREE_DECISION_PORT,
  MUTATION_LOG_PORT,
  PROGRAM_WALLET_PORT,
  type ICandidatePort,
  type IChainDeltaWaitPort,
  type IDecisionTrackingPort,
  type IFreeDecisionPort,
  type IMutationLogPort,
  type IProgramWalletPort,
} from '@coopenomics/innercoop';

/**
 * Порты ядра для «Благороста» в своём контейнере (487-45).
 *
 * Закреплены за пакетом `@voskhod/capital`: кандидаты во вступлении,
 * программные кошельки ЦПП, журнал мутаций, ожидание дельты цепи,
 * свободные решения совета и правила отслеживания решений онбординга.
 */
export const CAPITAL_REMOTE_PORTS = {
  /** Кандидаты во вступлении: список и поиск по имени аккаунта. */
  candidate: ['getCandidates', 'findByUsername'],
  /** Программный кошелёк ЦПП пайщика по ключу программы. */
  programWallet: ['getProgramWallet'],
  /** Журнал мутаций кооператива: чтение списка и записи по id. */
  mutationLog: ['findAll', 'findById', 'create'],
  /** Ожидание обработки дельты цепи парсером после транзакции. */
  chainDeltaWait: ['afterTransact'],
  /** Свободные решения совета: создание проекта, генерация документа и публикация. */
  freeDecision: ['createProjectOfFreeDecision', 'generateProjectOfFreeDecisionDocument', 'publishProjectOfFreeDecision'],
  /** Регистрация правила отслеживания решения совета для онбординга. */
  decisionTracking: ['registerTrackingRule'],
} as const;

export type CapitalRemotePortName = keyof typeof CAPITAL_REMOTE_PORTS;

/** Пакеты, которым ядро отвечает на порты «Благороста». */
export const CAPITAL_REMOTE_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/capital']);

export function isCapitalRemotePort(port: string): port is CapitalRemotePortName {
  return Object.prototype.hasOwnProperty.call(CAPITAL_REMOTE_PORTS, port);
}

@Injectable()
export class CapitalRemote {
  private readonly targets: Record<CapitalRemotePortName, object>;

  constructor(
    @Inject(CANDIDATE_PORT) candidate: ICandidatePort,
    @Inject(PROGRAM_WALLET_PORT) programWallet: IProgramWalletPort,
    @Inject(MUTATION_LOG_PORT) mutationLog: IMutationLogPort,
    @Inject(FREE_DECISION_PORT) freeDecision: IFreeDecisionPort,
    @Inject(DECISION_TRACKING_PORT) decisionTracking: IDecisionTrackingPort,
    @Optional() @Inject(CHAIN_DELTA_WAIT_PORT) chainDeltaWait: IChainDeltaWaitPort | null = null,
  ) {
    this.targets = {
      candidate,
      programWallet,
      mutationLog,
      freeDecision,
      decisionTracking,
      chainDeltaWait: chainDeltaWait ?? { afterTransact: async () => undefined },
    };
  }

  async call(packageId: string, port: CapitalRemotePortName, method: string, args: unknown[]): Promise<unknown> {
    if (!CAPITAL_REMOTE_PACKAGES.has(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_PACKAGE_ONLY', { package_id: packageId, port });
    }
    const target = this.targets[port] as Record<string, (...a: unknown[]) => unknown>;
    return target[method](...args);
  }
}
