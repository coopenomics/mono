import { Field, Float, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import GraphQLJSON from 'graphql-type-json';

export enum AiPendingActionStatus {
  pending = 'pending',
  processing = 'processing',
  confirmed = 'confirmed',
  cancelled = 'cancelled',
  failed = 'failed',
}

registerEnumType(AiPendingActionStatus, {
  name: 'AiPendingActionStatus',
  description: 'Статус предложенного ИИ-помощником действия',
});

@ObjectType('AiAssistantAccess')
export class AiAssistantAccessDTO {
  @Field(() => Boolean)
  enabled!: boolean;

  @Field(() => Boolean)
  canUse!: boolean;

  @Field(() => Boolean)
  canAdmin!: boolean;

  @Field(() => Boolean)
  voiceEnabled!: boolean;

  @Field(() => Int)
  voiceMaxDurationSec!: number;

  @Field(() => String, { nullable: true })
  roleGroup?: string | null;

  @Field(() => Float, { nullable: true })
  dailySpentRub?: number | null;

  @Field(() => Float, { nullable: true })
  dailyLimitRub?: number | null;

  @Field(() => Float, { nullable: true })
  monthlyGroupSpentRub?: number | null;

  @Field(() => Float, { nullable: true })
  monthlyGroupLimitRub?: number | null;

  @Field(() => Boolean)
  isFreeModel!: boolean;
}

@ObjectType('AiTestConnectionResult')
export class AiTestConnectionResultDTO {
  @Field(() => Boolean)
  ok!: boolean;

  @Field(() => String, { nullable: true })
  model?: string | null;

  @Field(() => Int)
  latencyMs!: number;

  @Field(() => String, { nullable: true })
  reply?: string | null;

  @Field(() => String, { nullable: true })
  error?: string | null;
}

@ObjectType('AiPendingAction')
export class AiPendingActionDTO {
  @Field(() => String)
  actionId!: string;

  @Field(() => String)
  mutation!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  variables?: Record<string, unknown> | null;

  @Field(() => String)
  summary!: string;

  @Field(() => AiPendingActionStatus)
  status!: AiPendingActionStatus;

  @Field(() => GraphQLJSON, { nullable: true })
  result?: unknown;

  @Field(() => String, { nullable: true })
  error?: string | null;
}

@ObjectType('AiSession')
export class AiSessionDTO {
  @Field(() => String)
  id!: string;

  @Field(() => String)
  username!: string;

  @Field(() => String)
  title!: string;

  @Field(() => String)
  contextType!: string;

  @Field(() => String, { nullable: true })
  contextId?: string | null;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('AiMessage')
export class AiMessageDTO {
  @Field(() => String)
  id!: string;

  @Field(() => String)
  sessionId!: string;

  @Field(() => String)
  role!: string;

  @Field(() => String)
  content!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  toolCalls?: unknown;

  @Field(() => AiPendingActionDTO, { nullable: true })
  pendingAction?: AiPendingActionDTO | null;

  @Field(() => Int)
  inputTokens!: number;

  @Field(() => Int)
  outputTokens!: number;

  @Field(() => Float)
  audioSeconds!: number;

  @Field(() => Float)
  costRub!: number;

  @Field(() => String, { nullable: true })
  model?: string | null;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('AiStreamEvent')
export class AiStreamEventDTO {
  @Field(() => String)
  sessionId!: string;

  @Field(() => String)
  type!: string; // 'thinking_start' | 'tool_status' | 'thinking_end' | 'token_chunk' | 'action_proposal' | 'done' | 'error'

  @Field(() => String, { nullable: true })
  text?: string | null;

  @Field(() => String, { nullable: true })
  toolName?: string | null;

  @Field(() => String, { nullable: true })
  toolStatus?: string | null;

  @Field(() => AiPendingActionDTO, { nullable: true })
  pendingAction?: AiPendingActionDTO | null;

  @Field(() => String, { nullable: true })
  messageId?: string | null;

  @Field(() => String, { nullable: true })
  error?: string | null;
}

@ObjectType('AiUsageUserRow')
export class AiUsageUserRowDTO {
  @Field(() => String)
  username!: string;

  @Field(() => String)
  displayName!: string;

  @Field(() => String)
  roleGroup!: string;

  @Field(() => Int)
  requestsCount!: number;

  @Field(() => Int)
  inputTokens!: number;

  @Field(() => Int)
  outputTokens!: number;

  @Field(() => Float)
  audioSeconds!: number;

  @Field(() => Float)
  textCostRub!: number;

  @Field(() => Float)
  voiceCostRub!: number;

  @Field(() => Float)
  costRub!: number;
}

@ObjectType('AiUsageDayRow')
export class AiUsageDayRowDTO {
  @Field(() => String)
  date!: string;

  @Field(() => Int)
  requestsCount!: number;

  @Field(() => Int)
  inputTokens!: number;

  @Field(() => Int)
  outputTokens!: number;

  @Field(() => Float)
  audioSeconds!: number;

  @Field(() => Float)
  costRub!: number;
}

@ObjectType('AiUsageSummary')
export class AiUsageSummaryDTO {
  @Field(() => String)
  yearMonth!: string;

  @Field(() => Int)
  totalRequests!: number;

  @Field(() => Int)
  totalInputTokens!: number;

  @Field(() => Int)
  totalOutputTokens!: number;

  @Field(() => Float)
  totalAudioSeconds!: number;

  @Field(() => Float)
  totalTextCostRub!: number;

  @Field(() => Float)
  totalVoiceCostRub!: number;

  @Field(() => Float)
  totalCostRub!: number;

  @Field(() => [AiUsageUserRowDTO])
  byUsers!: AiUsageUserRowDTO[];

  @Field(() => [AiUsageDayRowDTO])
  byDays!: AiUsageDayRowDTO[];
}

@ObjectType('AiVoiceTranscription')
export class AiVoiceTranscriptionDTO {
  @Field(() => String)
  text!: string;

  @Field(() => Float)
  audioSeconds!: number;

  @Field(() => Float)
  costRub!: number;
}

@ObjectType('AiUserMemory')
export class AiUserMemoryDTO {
  @Field(() => String)
  id!: string;

  @Field(() => String)
  fact!: string;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('AiAdminConfig')
export class AiAdminConfigDTO {
  @Field(() => Boolean)
  enabled!: boolean;

  @Field(() => Boolean)
  hasApiKey!: boolean;

  @Field(() => GraphQLJSON)
  config!: Record<string, unknown>;
}

@ObjectType('AiProviderModel')
export class AiProviderModelDTO {
  @Field(() => String)
  id!: string;

  @Field(() => String)
  name!: string;

  @Field(() => String)
  category!: string; // 'chat' | 'audio' | 'other'

  @Field(() => String)
  provider!: string; // 'cloud.ru' | 'external' | 'unknown'

  @Field(() => Int)
  contextLength!: number;

  @Field(() => Boolean)
  functionCalling!: boolean;

  @Field(() => Float)
  promptCostRub!: number;

  @Field(() => Float)
  generatedCostRub!: number;

  @Field(() => Boolean)
  isFree!: boolean;
}

@InputType('AiCreateSessionInput')
export class AiCreateSessionInputDTO {
  @Field(() => String, { nullable: true })
  title?: string;

  @Field(() => String, { nullable: true })
  contextType?: string;

  @Field(() => String, { nullable: true })
  contextId?: string;
}

@InputType('AiSendMessageInput')
export class AiSendMessageInputDTO {
  @Field(() => String)
  sessionId!: string;

  @Field(() => String)
  content!: string;

  @Field(() => String, { nullable: true })
  pageContext?: string;
}

@InputType('AiConfirmActionInput')
export class AiConfirmActionInputDTO {
  @Field(() => String)
  sessionId!: string;

  @Field(() => String)
  messageId!: string;

  @Field(() => String)
  actionId!: string;

  @Field(() => Boolean)
  approve!: boolean;
}

@InputType('AiUpdateConfigInput')
export class AiUpdateConfigInputDTO {
  @Field(() => GraphQLJSON)
  config!: Record<string, unknown>;
}

@InputType('AiTestConnectionInput')
export class AiTestConnectionInputDTO {
  @Field(() => String, { nullable: true })
  baseUrl?: string;

  @Field(() => String, { nullable: true })
  model?: string;

  @Field(() => String, { nullable: true })
  apiKey?: string;
}

@InputType('AiAnalyticsFilterInput')
export class AiAnalyticsFilterInputDTO {
  @Field(() => String, { nullable: true })
  yearMonth?: string;

  @Field(() => String, { nullable: true })
  dateFrom?: string;

  @Field(() => String, { nullable: true })
  dateTo?: string;

  @Field(() => String, { nullable: true })
  roleGroup?: string;

  @Field(() => String, { nullable: true })
  username?: string;
}

@InputType('AiTranscribeVoiceInput')
export class AiTranscribeVoiceInputDTO {
  @Field(() => String)
  audioBase64!: string;

  @Field(() => String, { nullable: true })
  mimeType?: string;

  @Field(() => Float)
  durationSeconds!: number;
}

@InputType('AiInvokeMentionInput')
export class AiInvokeMentionInputDTO {
  @Field(() => String)
  contextType!: string; // например: 'capital_issue'

  @Field(() => String)
  contextId!: string;

  @Field(() => String)
  prompt!: string;

  @Field(() => String, { nullable: true })
  contextSnapshot?: string;
}
