/**
 * Порты «Стола связи» для Благороста через приложение каталога (02.12.2026,
 * 487-42): ядро зовёт приложение-поставщика, без приложения чтения пусты,
 * даты по сети восстанавливаются в `Date`.
 */
import { AppPortNotConnectedError } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { AppPortMatrixRoomMessaging, AppPortProjectCommunicationArtifacts } from '~/extensions/apps-catalog-proxy/application/services/app-port-chatcoop';

describe('порты «Стола связи» через приложение каталога', () => {
  it('happy: объявление в комнату проекта — вызов порта приложения matrix-room-messaging с теми же данными', async () => {
    const catalog = { callAppPort: jest.fn(async () => '$event') };
    const port = new AppPortMatrixRoomMessaging(catalog as any);
    await expect(port.sendTextMessageAndPin({ matrixRoomId: '!r:m', plainTextBody: 'Компонент' })).resolves.toBe('$event');
    await port.unpinAndRedactAnnouncement({ matrixRoomId: '!r:m', rootEventId: '$event' });
    expect(catalog.callAppPort).toHaveBeenNthCalledWith(1, 'matrix-room-messaging', 'sendTextMessageAndPin', [{ matrixRoomId: '!r:m', plainTextBody: 'Компонент' }]);
    expect(catalog.callAppPort).toHaveBeenNthCalledWith(2, 'matrix-room-messaging', 'unpinAndRedactAnnouncement', [{ matrixRoomId: '!r:m', rootEventId: '$event' }]);
  });

  it('happy: расшифровки звонков — дата отсечки передаётся строкой ISO, даты ответа становятся Date', async () => {
    const catalog = {
      callAppPort: jest.fn(async (_port: string, method: string) =>
        method === 'listCompletedTranscriptionsEndedAfter'
          ? [{ id: 't1', matrixRoomId: '!r:m', roomName: 'Сад', startedAt: '2026-12-01T10:00:00.000Z', endedAt: null }]
          : '2026-12-01T11:00:00.000Z',
      ),
    };
    const port = new AppPortProjectCommunicationArtifacts(catalog as any);
    const heads = await port.listCompletedTranscriptionsEndedAfter(['!r:m'], new Date('2026-11-30T00:00:00.000Z'));
    expect(catalog.callAppPort).toHaveBeenCalledWith('project-communication-artifacts', 'listCompletedTranscriptionsEndedAfter', [['!r:m'], '2026-11-30T00:00:00.000Z']);
    expect(heads[0].startedAt).toEqual(new Date('2026-12-01T10:00:00.000Z'));
    expect(heads[0].endedAt).toBeNull();
    await expect(port.getMaxCompletedEndedAtForRooms(['!r:m'])).resolves.toEqual(new Date('2026-12-01T11:00:00.000Z'));
  });

  it('side: приложения нет — комнат, сообщений и расшифровок нет, Благорост ничего не объявляет', async () => {
    const catalog = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('project-communication-artifacts'); }) };
    const port = new AppPortProjectCommunicationArtifacts(catalog as any);
    await expect(port.listCommunicationRoomsForProject('ab'.repeat(32))).resolves.toEqual([]);
    await expect(port.listNonProjectCommunicationRooms()).resolves.toEqual([]);
    await expect(port.getMessagesForRoomAndUtcDate('!r:m', '2026-12-01')).resolves.toEqual([]);
    await expect(port.getMaxOriginServerTsForRoom('!r:m')).resolves.toBeNull();
    await expect(port.getMaxCompletedEndedAtForRooms(['!r:m'])).resolves.toBeNull();
    await expect(port.renderCompletedCallTranscriptionMarkdown('t1')).resolves.toBeNull();
  });

  it('break: запись в комнату без приложения — отказ доходит до Благороста; сбой приложения при чтении не превращается в «пусто»', async () => {
    const absent = { callAppPort: jest.fn(async () => { throw new AppPortNotConnectedError('matrix-room-messaging'); }) };
    await expect(new AppPortMatrixRoomMessaging(absent as any).sendTextMessage({ matrixRoomId: '!r:m', plainTextBody: 'x' })).rejects.toBeInstanceOf(AppPortNotConnectedError);
    const broken = { callAppPort: jest.fn(async () => { throw new Error('Matrix не отвечает'); }) };
    await expect(new AppPortProjectCommunicationArtifacts(broken as any).listCommunicationRoomsForProject('ab'.repeat(32))).rejects.toThrow('Matrix не отвечает');
  });
});
