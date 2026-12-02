/**
 * Порты «Стола связи» для Благороста после выноса chatcoop в приложение
 * каталога (02.12.2026, 487-42).
 *
 * Благорост объявляет в комнатах проекта новые компоненты и собирает
 * переписку и расшифровки звонков проекта для генерации. Раньше эти порты
 * отдавало встроенное расширение; теперь ядро зовёт приложение-поставщика
 * через посредника портов оркестратора.
 *
 * Приложения нет или оно выключено — чтения отвечают «пусто», и Благорост
 * ничего не объявляет и не собирает, как без Стола связи. Запись в комнату
 * без приложения — отказ: Благорост пишет в комнату, только когда прочитал
 * её у приложения, и сбой записи сам заносит в журнал.
 *
 * Даты по сети идут строкой ISO; здесь они снова становятся `Date`.
 */
import {
  MATRIX_ROOM_MESSAGING_APP_PORT_NAME,
  PROJECT_COMMUNICATION_ARTIFACTS_APP_PORT_NAME,
  type IMatrixRoomMessagingPort,
  type IProjectCommunicationArtifactsPort,
  type InnerCompletedCallTranscriptionHead,
  type InnerMatrixReplaceTextMessageInput,
  type InnerMatrixSendTextAndPinInput,
  type InnerMatrixSendTextMessageInput,
  type InnerMatrixUnpinAndRedactAnnouncementInput,
  type InnerNonProjectCommunicationRoomRef,
  type InnerProjectCommunicationRoomRef,
  type InnerRoomMessageLine,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

type AppPortCaller = Pick<AppsCatalogHttpService, 'callAppPort'>;

export class AppPortMatrixRoomMessaging implements IMatrixRoomMessagingPort {
  constructor(private readonly catalog: AppPortCaller) {}

  sendTextMessage(input: InnerMatrixSendTextMessageInput): Promise<string> {
    return this.write<string>('sendTextMessage', input);
  }

  sendTextMessageAndPin(input: InnerMatrixSendTextAndPinInput): Promise<string> {
    return this.write<string>('sendTextMessageAndPin', input);
  }

  async replaceTextMessage(input: InnerMatrixReplaceTextMessageInput): Promise<void> {
    await this.write('replaceTextMessage', input);
  }

  async unpinAndRedactAnnouncement(input: InnerMatrixUnpinAndRedactAnnouncementInput): Promise<void> {
    await this.write('unpinAndRedactAnnouncement', input);
  }

  private write<T>(method: string, input: unknown): Promise<T> {
    return this.catalog.callAppPort<T>(MATRIX_ROOM_MESSAGING_APP_PORT_NAME, method, [input]);
  }
}

export class AppPortProjectCommunicationArtifacts implements IProjectCommunicationArtifactsPort {
  constructor(private readonly catalog: AppPortCaller) {}

  async listCommunicationRoomsForProject(projectHash: string): Promise<InnerProjectCommunicationRoomRef[]> {
    return list(await this.read<InnerProjectCommunicationRoomRef[]>('listCommunicationRoomsForProject', [projectHash]));
  }

  async listNonProjectCommunicationRooms(): Promise<InnerNonProjectCommunicationRoomRef[]> {
    return list(await this.read<InnerNonProjectCommunicationRoomRef[]>('listNonProjectCommunicationRooms', []));
  }

  async listUtcDatesWithNewMessages(matrixRoomId: string, afterOriginServerTsExclusive: number): Promise<string[]> {
    return list(await this.read<string[]>('listUtcDatesWithNewMessages', [matrixRoomId, afterOriginServerTsExclusive]));
  }

  async getMessagesForRoomAndUtcDate(matrixRoomId: string, utcDate: string): Promise<InnerRoomMessageLine[]> {
    return list(await this.read<InnerRoomMessageLine[]>('getMessagesForRoomAndUtcDate', [matrixRoomId, utcDate]));
  }

  async getMaxOriginServerTsForRoom(matrixRoomId: string): Promise<number | null> {
    const ts = await this.read<number>('getMaxOriginServerTsForRoom', [matrixRoomId]);
    return typeof ts === 'number' ? ts : null;
  }

  async listCompletedTranscriptionsEndedAfter(
    matrixRoomIds: string[],
    endedAfterExclusive: Date,
  ): Promise<InnerCompletedCallTranscriptionHead[]> {
    const heads = list(
      await this.read<Array<Omit<InnerCompletedCallTranscriptionHead, 'startedAt' | 'endedAt'> & { startedAt: string; endedAt: string | null }>>(
        'listCompletedTranscriptionsEndedAfter',
        [matrixRoomIds, endedAfterExclusive.toISOString()],
      ),
    );
    return heads.map((head) => ({ ...head, startedAt: new Date(head.startedAt), endedAt: head.endedAt === null ? null : new Date(head.endedAt) }));
  }

  async getMaxCompletedEndedAtForRooms(matrixRoomIds: string[]): Promise<Date | null> {
    const at = await this.read<string>('getMaxCompletedEndedAtForRooms', [matrixRoomIds]);
    return typeof at === 'string' ? new Date(at) : null;
  }

  async renderCompletedCallTranscriptionMarkdown(transcriptionId: string): Promise<string | null> {
    const markdown = await this.read<string>('renderCompletedCallTranscriptionMarkdown', [transcriptionId]);
    return typeof markdown === 'string' ? markdown : null;
  }

  /** Чтение у приложения; приложения нет — `null`. */
  private async read<T>(method: string, args: unknown[]): Promise<T | null> {
    try {
      return await this.catalog.callAppPort<T>(PROJECT_COMMUNICATION_ARTIFACTS_APP_PORT_NAME, method, args);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return null;
      throw error;
    }
  }
}

function list<T>(value: T[] | null): T[] {
  return Array.isArray(value) ? value : [];
}
