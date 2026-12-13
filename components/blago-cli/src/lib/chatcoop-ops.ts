// Локальные GraphQL-операции ChatCoop (вынесенного в app-chatcoop) для blago-cli.
// Используют префиксированные типы Chatcoop* из схемы app-chatcoop.

import { Zeus } from '@coopenomics/sdk'

const { $ } = Zeus

const rawTranscriptionSegmentSelector = {
  id: true,
  speakerIdentity: true,
  speakerName: true,
  text: true,
  startOffset: true,
  endOffset: true,
  createdAt: true,
} as const

const rawCallTranscriptionSelector = {
  id: true,
  roomId: true,
  roomName: true,
  startedAt: true,
  endedAt: true,
  participants: true,
  status: true,
  memo: true,
  createdAt: true,
  updatedAt: true,
} as const

const rawCallTranscriptionWithSegmentsSelector = {
  transcription: rawCallTranscriptionSelector,
  segments: rawTranscriptionSegmentSelector,
} as const

const rawChatcoopProjectCommunicationRoomSelector = {
  matrixRoomId: true,
  displayLabel: true,
} as const

const rawChatcoopNonProjectCommunicationRoomSelector = {
  matrixRoomId: true,
  displayLabel: true,
  kind: true,
} as const

const rawChatcoopRoomMessageLineSelector = {
  originServerTs: true,
  authorLabel: true,
  coopUsername: true,
  kind: true,
  bodyText: true,
} as const

export const ChatCoopMutations = {
  UpdateTranscriptionMemo: {
    name: 'chatcoopUpdateTranscriptionMemo' as const,
    mutation: {
      chatcoopUpdateTranscriptionMemo: [
        { data: $('data', 'ChatcoopUpdateCallTranscriptionMemoInput!' as never) },
        rawCallTranscriptionSelector,
      ],
    } as any,
  },
}

export const ChatCoopQueries = {
  GetMaxOriginServerTsForRoom: {
    name: 'chatcoopGetMaxOriginServerTsForRoom' as const,
    query: {
      chatcoopGetMaxOriginServerTsForRoom: [
        { data: $('data', 'ChatcoopGetMaxOriginServerTsForRoomInput!' as never) },
        true,
      ],
    } as any,
  },
  GetRoomMessagesForUtcDate: {
    name: 'chatcoopGetRoomMessagesForUtcDate' as const,
    query: {
      chatcoopGetRoomMessagesForUtcDate: [
        { data: $('data', 'ChatcoopGetRoomMessagesForUtcDateInput!' as never) },
        rawChatcoopRoomMessageLineSelector,
      ],
    } as any,
  },
  GetTranscription: {
    name: 'chatcoopGetTranscription' as const,
    query: {
      chatcoopGetTranscription: [
        { data: $('data', 'ChatcoopGetTranscriptionInput!' as never) },
        rawCallTranscriptionWithSegmentsSelector,
      ],
    } as any,
  },
  GetTranscriptions: {
    name: 'chatcoopGetTranscriptions' as const,
    query: {
      chatcoopGetTranscriptions: [
        { data: $('data', 'ChatcoopGetTranscriptionsInput' as never) },
        rawCallTranscriptionSelector,
      ],
    } as any,
  },
  ListNonProjectCommunicationRooms: {
    name: 'chatcoopListNonProjectCommunicationRooms' as const,
    query: {
      chatcoopListNonProjectCommunicationRooms: rawChatcoopNonProjectCommunicationRoomSelector,
    } as any,
  },
  ListProjectCommunicationRooms: {
    name: 'chatcoopListProjectCommunicationRooms' as const,
    query: {
      chatcoopListProjectCommunicationRooms: [
        { data: $('data', 'ChatcoopGetProjectCommunicationRoomsInput!' as never) },
        rawChatcoopProjectCommunicationRoomSelector,
      ],
    } as any,
  },
  ListUtcDatesWithNewRoomMessages: {
    name: 'chatcoopListUtcDatesWithNewRoomMessages' as const,
    query: {
      chatcoopListUtcDatesWithNewRoomMessages: [
        { data: $('data', 'ChatcoopListUtcDatesWithNewRoomMessagesInput!' as never) },
        true,
      ],
    } as any,
  },
}
