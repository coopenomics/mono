import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { DomainError, KYSELY } from '@coopenomics/extension-kit';
import { ACCOUNT_PORT, type IAccountPort } from '@coopenomics/innercoop';
import type { IAiAssistantConfig } from '../../ai-assistant.config';
import type {
  AiAnalyticsFilterInputDTO,
  AiAssistantAccessDTO,
  AiUsageDayRowDTO,
  AiUsageSummaryDTO,
  AiUsageUserRowDTO,
} from '../dto/ai-assistant.dto';
import { AiConfigService } from './ai-config.service';

export type AiRoleGroup = 'chairman' | 'council' | 'participant';

export interface AiCallerUser {
  username: string;
  role?: string;
  status?: string;
}

export interface EffectiveQuota {
  allowed: boolean;
  roleGroup: AiRoleGroup;
  dailyLimitRub: number; // 0 = без ограничения
  monthlyUserLimitRub: number; // 0 = без ограничения
  monthlyGroupLimitRub: number; // 0 = без ограничения
}

@Injectable()
export class AiQuotaService {
  private readonly rateBuckets = new Map<string, number[]>();

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Inject(KYSELY) private readonly db: Kysely<any>,
    @Inject(ACCOUNT_PORT) private readonly accounts: IAccountPort,
    private readonly configService: AiConfigService
  ) {}

  resolveRoleGroup(user: AiCallerUser): AiRoleGroup {
    if (user.role === 'chairman') return 'chairman';
    if (user.role === 'member') return 'council';
    return 'participant';
  }

  resolveEffectiveQuota(config: IAiAssistantConfig, user: AiCallerUser): EffectiveQuota {
    const roleGroup = this.resolveRoleGroup(user);
    // Для не-совета требуется активный статус пайщика (как в memberRolesOf)
    if (roleGroup === 'participant' && user.status !== 'active') {
      return {
        allowed: false,
        roleGroup,
        dailyLimitRub: 0,
        monthlyUserLimitRub: 0,
        monthlyGroupLimitRub: 0,
      };
    }

    const override = config.user_overrides.find((u) => u.username === user.username);
    const groupRule =
      roleGroup === 'chairman'
        ? config.group_quotas.chairman
        : roleGroup === 'council'
          ? config.group_quotas.council
          : config.group_quotas.participants;

    if (override) {
      return {
        allowed: override.enabled,
        roleGroup,
        dailyLimitRub: override.daily_limit_rub,
        monthlyUserLimitRub: override.monthly_limit_rub,
        monthlyGroupLimitRub: groupRule.monthly_group_limit_rub,
      };
    }

    // Председатель всегда имеет доступ, если расширение включено
    const allowed = roleGroup === 'chairman' ? true : groupRule.enabled;
    return {
      allowed,
      roleGroup,
      dailyLimitRub: groupRule.daily_user_limit_rub,
      monthlyUserLimitRub: 0,
      monthlyGroupLimitRub: groupRule.monthly_group_limit_rub,
    };
  }

  private getCurrentDateKeys(): { today: string; yearMonth: string } {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const yearMonth = today.slice(0, 7);
    return { today, yearMonth };
  }

  async getSpentRub(username: string, roleGroup: AiRoleGroup): Promise<{
    dailyUserRub: number;
    monthlyUserRub: number;
    monthlyGroupRub: number;
  }> {
    const { today, yearMonth } = this.getCurrentDateKeys();

    const [dailyRow, monthlyUserRow, monthlyGroupRow] = await Promise.all([
      this.db
        .selectFrom('ai_usage_log')
        .select(sql<number>`COALESCE(SUM(cost_rub), 0)`.as('total'))
        .where('username', '=', username)
        .where('date', '=', today)
        .executeTakeFirst(),
      this.db
        .selectFrom('ai_usage_log')
        .select(sql<number>`COALESCE(SUM(cost_rub), 0)`.as('total'))
        .where('username', '=', username)
        .where('year_month', '=', yearMonth)
        .executeTakeFirst(),
      this.db
        .selectFrom('ai_usage_log')
        .select(sql<number>`COALESCE(SUM(cost_rub), 0)`.as('total'))
        .where('role_group', '=', roleGroup)
        .where('year_month', '=', yearMonth)
        .executeTakeFirst(),
    ]);

    return {
      dailyUserRub: Number(dailyRow?.total ?? 0),
      monthlyUserRub: Number(monthlyUserRow?.total ?? 0),
      monthlyGroupRub: Number(monthlyGroupRow?.total ?? 0),
    };
  }

  async getAccessInfo(user: AiCallerUser): Promise<AiAssistantAccessDTO> {
    const { enabled, config } = await this.configService.getResolved();
    const roleGroup = this.resolveRoleGroup(user);
    const canAdmin = roleGroup === 'chairman';
    const isFreeModel = config.price_input_per_1m_rub === 0 && config.price_output_per_1m_rub === 0;

    if (!enabled) {
      return {
        enabled: false,
        canUse: false,
        canAdmin,
        voiceEnabled: false,
        voiceMaxDurationSec: config.voice_max_duration_sec,
        roleGroup,
        isFreeModel,
      };
    }

    const quota = this.resolveEffectiveQuota(config, user);
    const spent = quota.allowed
      ? await this.getSpentRub(user.username, roleGroup)
      : { dailyUserRub: 0, monthlyUserRub: 0, monthlyGroupRub: 0 };

    return {
      enabled: true,
      canUse: quota.allowed,
      canAdmin,
      voiceEnabled: config.voice_enabled,
      voiceMaxDurationSec: config.voice_max_duration_sec,
      roleGroup,
      dailySpentRub: Number(spent.dailyUserRub.toFixed(4)),
      dailyLimitRub: quota.dailyLimitRub,
      monthlyGroupSpentRub: Number(spent.monthlyGroupRub.toFixed(4)),
      monthlyGroupLimitRub: quota.monthlyGroupLimitRub,
      isFreeModel,
    };
  }

  /**
   * Проверка допуска, rate limit и рублёвых лимитов перед вызовом LLM или Whisper.
   */
  async assertCanExecute(
    user: AiCallerUser,
    kind: 'text' | 'voice'
  ): Promise<{ config: IAiAssistantConfig; roleGroup: AiRoleGroup }> {
    const { enabled, config } = await this.configService.getResolved();
    if (!enabled) {
      throw DomainError.forbidden('AI_ASSISTANT_DISABLED');
    }

    const quota = this.resolveEffectiveQuota(config, user);
    if (!quota.allowed) {
      throw DomainError.forbidden('AI_ASSISTANT_ACCESS_DENIED');
    }

    // Rate limit (запросов в минуту) с очисткой устаревших бакетов
    const now = Date.now();
    const windowStart = now - 60_000;
    if (this.rateBuckets.size > 500) {
      for (const [k, list] of this.rateBuckets.entries()) {
        if (list.every((ts) => ts < windowStart)) this.rateBuckets.delete(k);
      }
    }
    const prev = (this.rateBuckets.get(user.username) ?? []).filter((ts) => ts >= windowStart);
    if (prev.length >= config.rate_limit_per_minute) {
      throw DomainError.forbidden('AI_ASSISTANT_RATE_LIMIT_EXCEEDED');
    }
    prev.push(now);
    this.rateBuckets.set(user.username, prev);

    // Если стоимость равна 0 ₽ — денежные лимиты не блокируют работу
    const isFree =
      kind === 'text'
        ? config.price_input_per_1m_rub === 0 && config.price_output_per_1m_rub === 0
        : config.voice_price_per_sec_rub === 0;

    if (!isFree) {
      const spent = await this.getSpentRub(user.username, quota.roleGroup);
      if (quota.dailyLimitRub > 0 && spent.dailyUserRub >= quota.dailyLimitRub) {
        throw DomainError.forbidden('AI_ASSISTANT_DAILY_LIMIT_EXCEEDED');
      }
      if (quota.monthlyUserLimitRub > 0 && spent.monthlyUserRub >= quota.monthlyUserLimitRub) {
        throw DomainError.forbidden('AI_ASSISTANT_MONTHLY_USER_LIMIT_EXCEEDED');
      }
      if (quota.monthlyGroupLimitRub > 0 && spent.monthlyGroupRub >= quota.monthlyGroupLimitRub) {
        throw DomainError.forbidden('AI_ASSISTANT_MONTHLY_GROUP_LIMIT_EXCEEDED');
      }
    }

    return { config, roleGroup: quota.roleGroup };
  }

  calculateTextCostRub(config: IAiAssistantConfig, inputTokens: number, outputTokens: number): number {
    const inCost = (inputTokens / 1_000_000) * config.price_input_per_1m_rub;
    const outCost = (outputTokens / 1_000_000) * config.price_output_per_1m_rub;
    return Number((inCost + outCost).toFixed(6));
  }

  calculateVoiceCostRub(config: IAiAssistantConfig, audioSeconds: number): number {
    return Number((audioSeconds * config.voice_price_per_sec_rub).toFixed(6));
  }

  async recordUsage(params: {
    username: string;
    roleGroup: AiRoleGroup;
    model: string;
    inputTokens?: number;
    outputTokens?: number;
    audioSeconds?: number;
    costRub: number;
  }): Promise<void> {
    const { today, yearMonth } = this.getCurrentDateKeys();
    await this.db
      .insertInto('ai_usage_log')
      .values({
        date: today,
        year_month: yearMonth,
        username: params.username,
        role_group: params.roleGroup,
        model: params.model,
        input_tokens: params.inputTokens ?? 0,
        output_tokens: params.outputTokens ?? 0,
        audio_seconds: params.audioSeconds ?? 0,
        cost_rub: params.costRub,
        requests_count: 1,
      })
      .execute();
  }

  async getAnalytics(filter?: AiAnalyticsFilterInputDTO): Promise<AiUsageSummaryDTO> {
    const { yearMonth: defaultMonth } = this.getCurrentDateKeys();
    const dateFrom = filter?.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateFrom) ? filter.dateFrom : undefined;
    const dateTo = filter?.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(filter.dateTo) ? filter.dateTo : undefined;
    const yearMonth = filter?.yearMonth || (dateFrom ? dateFrom.slice(0, 7) : defaultMonth);

    let userQuery = this.db
      .selectFrom('ai_usage_log')
      .select([
        'username',
        'role_group',
        sql<number>`COALESCE(SUM(requests_count), 0)`.as('requests_count'),
        sql<number>`COALESCE(SUM(input_tokens), 0)`.as('input_tokens'),
        sql<number>`COALESCE(SUM(output_tokens), 0)`.as('output_tokens'),
        sql<number>`COALESCE(SUM(audio_seconds), 0)`.as('audio_seconds'),
        sql<number>`COALESCE(SUM(CASE WHEN audio_seconds = 0 THEN cost_rub ELSE 0 END), 0)`.as('text_cost_rub'),
        sql<number>`COALESCE(SUM(CASE WHEN audio_seconds > 0 THEN cost_rub ELSE 0 END), 0)`.as('voice_cost_rub'),
        sql<number>`COALESCE(SUM(cost_rub), 0)`.as('cost_rub'),
      ]);

    let dayQuery = this.db
      .selectFrom('ai_usage_log')
      .select([
        sql<string>`TO_CHAR(date, 'YYYY-MM-DD')`.as('date_str'),
        sql<number>`COALESCE(SUM(requests_count), 0)`.as('requests_count'),
        sql<number>`COALESCE(SUM(input_tokens), 0)`.as('input_tokens'),
        sql<number>`COALESCE(SUM(output_tokens), 0)`.as('output_tokens'),
        sql<number>`COALESCE(SUM(audio_seconds), 0)`.as('audio_seconds'),
        sql<number>`COALESCE(SUM(CASE WHEN audio_seconds = 0 THEN cost_rub ELSE 0 END), 0)`.as('text_cost_rub'),
        sql<number>`COALESCE(SUM(CASE WHEN audio_seconds > 0 THEN cost_rub ELSE 0 END), 0)`.as('voice_cost_rub'),
        sql<number>`COALESCE(SUM(cost_rub), 0)`.as('cost_rub'),
      ]);

    if (dateFrom || dateTo) {
      if (dateFrom) {
        userQuery = userQuery.where('date', '>=', dateFrom);
        dayQuery = dayQuery.where('date', '>=', dateFrom);
      }
      if (dateTo) {
        userQuery = userQuery.where('date', '<=', dateTo);
        dayQuery = dayQuery.where('date', '<=', dateTo);
      }
    } else {
      userQuery = userQuery.where('year_month', '=', yearMonth);
      dayQuery = dayQuery.where('year_month', '=', yearMonth);
    }

    if (filter?.roleGroup) {
      userQuery = userQuery.where('role_group', '=', filter.roleGroup);
      dayQuery = dayQuery.where('role_group', '=', filter.roleGroup);
    }
    if (filter?.username) {
      userQuery = userQuery.where('username', '=', filter.username);
      dayQuery = dayQuery.where('username', '=', filter.username);
    }

    const [userRows, dayRows] = await Promise.all([
      userQuery.groupBy(['username', 'role_group']).orderBy(sql`SUM(cost_rub)`, 'desc').execute(),
      dayQuery.groupBy('date').orderBy('date', 'asc').execute(),
    ]);

    const byUsers: AiUsageUserRowDTO[] = await Promise.all(
      userRows.map(async (r: Record<string, unknown>) => {
        const uname = String(r.username);
        let displayName = uname;
        try {
          displayName = (await this.accounts.getDisplayName(uname))?.trim() || uname;
        } catch {
          displayName = uname;
        }
        return {
          username: uname,
          displayName,
          roleGroup: String(r.role_group),
          requestsCount: Number(r.requests_count ?? 0),
          inputTokens: Number(r.input_tokens ?? 0),
          outputTokens: Number(r.output_tokens ?? 0),
          audioSeconds: Number(r.audio_seconds ?? 0),
          textCostRub: Number(Number(r.text_cost_rub ?? 0).toFixed(4)),
          voiceCostRub: Number(Number(r.voice_cost_rub ?? 0).toFixed(4)),
          costRub: Number(Number(r.cost_rub ?? 0).toFixed(4)),
        };
      })
    );

    const byDays: AiUsageDayRowDTO[] = dayRows.map((r: Record<string, unknown>) => ({
      date: String(r.date_str),
      requestsCount: Number(r.requests_count ?? 0),
      inputTokens: Number(r.input_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      audioSeconds: Number(r.audio_seconds ?? 0),
      costRub: Number(Number(r.cost_rub ?? 0).toFixed(4)),
    }));

    const totalRequests = byUsers.reduce((acc, r) => acc + r.requestsCount, 0);
    const totalInputTokens = byUsers.reduce((acc, r) => acc + r.inputTokens, 0);
    const totalOutputTokens = byUsers.reduce((acc, r) => acc + r.outputTokens, 0);
    const totalAudioSeconds = Number(byUsers.reduce((acc, r) => acc + r.audioSeconds, 0).toFixed(2));
    const totalTextCostRub = Number(byUsers.reduce((acc, r) => acc + r.textCostRub, 0).toFixed(4));
    const totalVoiceCostRub = Number(byUsers.reduce((acc, r) => acc + r.voiceCostRub, 0).toFixed(4));
    const totalCostRub = Number(byUsers.reduce((acc, r) => acc + r.costRub, 0).toFixed(4));

    return {
      yearMonth,
      totalRequests,
      totalInputTokens,
      totalOutputTokens,
      totalAudioSeconds,
      totalTextCostRub,
      totalVoiceCostRub,
      totalCostRub,
      byUsers,
      byDays,
    };
  }
}
