import { Inject, Injectable, Optional } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import {
  CANDIDATE_PORT,
  CHAIN_DELTA_WAIT_PORT,
  DECISION_TRACKING_PORT,
  FREE_DECISION_PORT,
  MATRIX_ROOM_MESSAGING_PORT,
  MUTATION_LOG_PORT,
  PROGRAM_WALLET_PORT,
  PROJECT_COMMUNICATION_ARTIFACTS_PORT,
  type ICandidatePort,
  type IChainDeltaWaitPort,
  type IDecisionTrackingPort,
  type IFreeDecisionPort,
  type IMatrixRoomMessagingPort,
  type IMutationLogPort,
  type IProgramWalletPort,
  type IProjectCommunicationArtifactsPort,
} from '@coopenomics/innercoop';

/**
 * Порты ядра для «Благороста» в своём контейнере (487-45).
 *
 * Закреплены за пакетом `@voskhod/capital`: кандидаты во вступлении,
 * программные кошельки ЦПП, журнал мутаций, ожидание дельты цепи,
 * свободные решения совета, правила отслеживания решений онбординга и
 * пересылка к портам «Стола связи» (объявления в комнатах проектов и
 * артефакты переписки/звонков).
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
  /** Отправка, замена и снятие объявлений в комнатах проектов Matrix («Стол связи»). */
  matrixRoomMessaging: ['sendTextMessage', 'sendTextMessageAndPin', 'replaceTextMessage', 'unpinAndRedactAnnouncement'],
  /** Чтение комнат, переписки и расшифровок звонков проектов («Стол связи»). */
  projectCommunicationArtifacts: [
    'listCommunicationRoomsForProject',
    'listNonProjectCommunicationRooms',
    'listUtcDatesWithNewMessages',
    'getMessagesForRoomAndUtcDate',
    'getMaxOriginServerTsForRoom',
    'listCompletedTranscriptionsEndedAfter',
    'getMaxCompletedEndedAtForRooms',
    'renderCompletedCallTranscriptionMarkdown',
  ],
} as const;

export type CapitalRemotePortName = keyof typeof CAPITAL_REMOTE_PORTS;

/** Пакеты, которым ядро отвечает на порты «Благороста». */
export const CAPITAL_REMOTE_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/capital']);

export function isCapitalRemotePort(port: string): port is CapitalRemotePortName {
  return Object.prototype.hasOwnProperty.call(CAPITAL_REMOTE_PORTS, port);
}

const NOOP_ARTIFACTS: IProjectCommunicationArtifactsPort = {
  listCommunicationRoomsForProject: async () => [],
  listNonProjectCommunicationRooms: async () => [],
  listUtcDatesWithNewMessages: async () => [],
  getMessagesForRoomAndUtcDate: async () => [],
  getMaxOriginServerTsForRoom: async () => null,
  listCompletedTranscriptionsEndedAfter: async () => [],
  getMaxCompletedEndedAtForRooms: async () => null,
  renderCompletedCallTranscriptionMarkdown: async () => null,
};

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
    @Optional() @Inject(MATRIX_ROOM_MESSAGING_PORT) matrixRoomMessaging: IMatrixRoomMessagingPort | null = null,
    @Optional()
    @Inject(PROJECT_COMMUNICATION_ARTIFACTS_PORT)
    projectCommunicationArtifacts: IProjectCommunicationArtifactsPort | null = null,
  ) {
    const artifacts = projectCommunicationArtifacts ?? NOOP_ARTIFACTS;
    this.targets = {
      candidate,
      programWallet,
      mutationLog,
      freeDecision,
      decisionTracking,
      chainDeltaWait: chainDeltaWait ?? { afterTransact: async () => undefined },
      matrixRoomMessaging: matrixRoomMessaging ?? {
        sendTextMessage: async () => {
          throw DomainError.badRequest('APPS_CATALOG_PROXY_CHATCOOP_PORT_UNAVAILABLE', { port: 'matrixRoomMessaging' });
        },
        sendTextMessageAndPin: async () => {
          throw DomainError.badRequest('APPS_CATALOG_PROXY_CHATCOOP_PORT_UNAVAILABLE', { port: 'matrixRoomMessaging' });
        },
        replaceTextMessage: async () => {
          throw DomainError.badRequest('APPS_CATALOG_PROXY_CHATCOOP_PORT_UNAVAILABLE', { port: 'matrixRoomMessaging' });
        },
        unpinAndRedactAnnouncement: async () => {
          throw DomainError.badRequest('APPS_CATALOG_PROXY_CHATCOOP_PORT_UNAVAILABLE', { port: 'matrixRoomMessaging' });
        },
      },
      projectCommunicationArtifacts: {
        listCommunicationRoomsForProject: (projectHash: string) => artifacts.listCommunicationRoomsForProject(projectHash),
        listNonProjectCommunicationRooms: () => artifacts.listNonProjectCommunicationRooms(),
        listUtcDatesWithNewMessages: (matrixRoomId: string, afterOriginServerTsExclusive: number) =>
          artifacts.listUtcDatesWithNewMessages(matrixRoomId, afterOriginServerTsExclusive),
        getMessagesForRoomAndUtcDate: (matrixRoomId: string, utcDate: string) =>
          artifacts.getMessagesForRoomAndUtcDate(matrixRoomId, utcDate),
        getMaxOriginServerTsForRoom: (matrixRoomId: string) => artifacts.getMaxOriginServerTsForRoom(matrixRoomId),
        listCompletedTranscriptionsEndedAfter: (matrixRoomIds: string[], endedAfterExclusive: Date | string) =>
          artifacts.listCompletedTranscriptionsEndedAfter(
            matrixRoomIds,
            typeof endedAfterExclusive === 'string' ? new Date(endedAfterExclusive) : endedAfterExclusive,
          ),
        getMaxCompletedEndedAtForRooms: (matrixRoomIds: string[]) => artifacts.getMaxCompletedEndedAtForRooms(matrixRoomIds),
        renderCompletedCallTranscriptionMarkdown: (transcriptionId: string) =>
          artifacts.renderCompletedCallTranscriptionMarkdown(transcriptionId),
      },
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
