import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { DomainError, KYSELY } from '@coopenomics/extension-kit';
import { ACCOUNT_PORT, MonoAccountStatus, type IAccountPort } from '@coopenomics/innercoop';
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
  status?: MonoAccountStatus;
}

export interface EffectiveQuota {
  allowed: boolean;
  roleGroup: AiRoleGroup;
  dailyLimitRub: number; // 0 = без ограничения
  monthlyUserLimitRub: number; // 0 = без ограничения
  monthlyGroupLimitRub: number; // 0 = без ограничения
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidYearMonth(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const [year, month] = value.split('-').map(Number);
  return year >= 1970 && year <= 2100 && month >= 1 && month <= 12;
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

  async resolveCallerByUsername(username: string): Promise<AiCallerUser | null> {
    const clean = username.trim();
    if (!clean) return null;
    try {
      const account = await this.accounts.getAccount(clean);
      if (!account?.provider_account) return null;
      return {
        username: clean,
        role: account.provider_account.role,
        status: account.provider_account.status,
      };
    } catch {
      return null;
    }
  }

  resolveRoleGroup(user: AiCallerUser): AiRoleGroup {
    if (user.role === 'chairman') return 'chairman';
    if (user.role === 'member') return 'council';
    return 'participant';
  }

  resolveEffectiveQuota(config: IAiAssistantConfig, user: AiCallerUser): EffectiveQuota {
    const roleGroup = this.resolveRoleGroup(user);
    if (roleGroup === 'participant' && user.status !== MonoAccountStatus.Active) {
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
    const today = new Date().toISOString().slice(0, 10);
    return { today, yearMonth: today.slice(0, 7) };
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

  private enforceRateLimit(username: string, rateLimitPerMinute: number): void {
    const now = Date.now();
    const windowStart = now - 60_000;
    if (this.rateBuckets.size > 500) {
      for (const [k, list] of this.rateBuckets.entries()) {
        if (list.every((ts) => ts < windowStart)) this.rateBuckets.delete(k);
      }
    }
    const prev = (this.rateBuckets.get(username) ?? []).filter((ts) => ts >= windowStart);
    if (prev.length >= rateLimitPerMinute) {
      throw DomainError.forbidden('AI_ASSISTANT_RATE_LIMIT_EXCEEDED');
    }
    prev.push(now);
    this.rateBuckets.set(username, prev);
  }

  private async enforceMoneyLimits(username: string, quota: EffectiveQuota): Promise<void> {
    const spent = await this.getSpentRub(username, quota.roleGroup);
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

    this.enforceRateLimit(user.username, config.rate_limit_per_minute);

    const isFree =
      kind === 'text'
        ? config.price_input_per_1m_rub === 0 && config.price_output_per_1m_rub === 0
        : config.voice_price_per_sec_rub === 0;

    if (!isFree) {
      await this.enforceMoneyLimits(user.username, quota);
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

  private validateAnalyticsFilterDates(filter?: AiAnalyticsFilterInputDTO): void {
    const invalidDate = Boolean(
      (filter?.dateFrom && !isValidIsoDate(filter.dateFrom)) ||
        (filter?.dateTo && !isValidIsoDate(filter.dateTo)) ||
        (filter?.yearMonth && !isValidYearMonth(filter.yearMonth))
    );
    if (invalidDate) {
      throw DomainError.badRequest('AI_ASSISTANT_INVALID_DATE');
    }
  }

  private parseAnalyticsRange(filter?: AiAnalyticsFilterInputDTO): {
    dateFrom?: string;
    dateTo?: string;
    yearMonth: string;
  } {
    this.validateAnalyticsFilterDates(filter);
    const { yearMonth: defaultMonth } = this.getCurrentDateKeys();
    const dateFrom = filter?.dateFrom || undefined;
    const dateTo = filter?.dateTo || undefined;
    const yearMonth = filter?.yearMonth || (dateFrom ? dateFrom.slice(0, 7) : defaultMonth);
    return { dateFrom, dateTo, yearMonth };
  }

  private async mapUserAnalyticsRows(userRows: Array<Record<string, unknown>>): Promise<AiUsageUserRowDTO[]> {
    return Promise.all(
      userRows.map(async (r) => {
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
  }

  private applyAnalyticsFilters<Q extends { where: (...args: unknown[]) => Q }>(
    query: Q,
    range: { dateFrom?: string; dateTo?: string; yearMonth: string },
    filter?: AiAnalyticsFilterInputDTO
  ): Q {
    let q = query;
    if (range.dateFrom || range.dateTo) {
      if (range.dateFrom) q = q.where('date', '>=', range.dateFrom);
      if (range.dateTo) q = q.where('date', '<=', range.dateTo);
    } else {
      q = q.where('year_month', '=', range.yearMonth);
    }
    if (filter?.roleGroup) q = q.where('role_group', '=', filter.roleGroup);
    if (filter?.username) q = q.where('username', '=', filter.username);
    return q;
  }

  async getAnalytics(filter?: AiAnalyticsFilterInputDTO): Promise<AiUsageSummaryDTO> {
    const range = this.parseAnalyticsRange(filter);

    const baseUserQuery = this.db.selectFrom('ai_usage_log').select([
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

    const baseDayQuery = this.db.selectFrom('ai_usage_log').select([
      sql<string>`TO_CHAR(date, 'YYYY-MM-DD')`.as('date_str'),
      sql<number>`COALESCE(SUM(requests_count), 0)`.as('requests_count'),
      sql<number>`COALESCE(SUM(input_tokens), 0)`.as('input_tokens'),
      sql<number>`COALESCE(SUM(output_tokens), 0)`.as('output_tokens'),
      sql<number>`COALESCE(SUM(audio_seconds), 0)`.as('audio_seconds'),
      sql<number>`COALESCE(SUM(cost_rub), 0)`.as('cost_rub'),
    ]);

    const userQuery = this.applyAnalyticsFilters(baseUserQuery as never, range, filter) as typeof baseUserQuery;
    const dayQuery = this.applyAnalyticsFilters(baseDayQuery as never, range, filter) as typeof baseDayQuery;

    const [userRows, dayRows] = await Promise.all([
      userQuery.groupBy(['username', 'role_group']).orderBy(sql`SUM(cost_rub)`, 'desc').execute(),
      dayQuery.groupBy('date').orderBy('date', 'asc').execute(),
    ]);

    const byUsers = await this.mapUserAnalyticsRows(userRows as Array<Record<string, unknown>>);
    const byDays: AiUsageDayRowDTO[] = (dayRows as Array<Record<string, unknown>>).map((r) => ({
      date: String(r.date_str),
      requestsCount: Number(r.requests_count ?? 0),
      inputTokens: Number(r.input_tokens ?? 0),
      outputTokens: Number(r.output_tokens ?? 0),
      audioSeconds: Number(r.audio_seconds ?? 0),
      costRub: Number(Number(r.cost_rub ?? 0).toFixed(4)),
    }));

    return {
      yearMonth: range.yearMonth,
      totalRequests: byUsers.reduce((acc, r) => acc + r.requestsCount, 0),
      totalInputTokens: byUsers.reduce((acc, r) => acc + r.inputTokens, 0),
      totalOutputTokens: byUsers.reduce((acc, r) => acc + r.outputTokens, 0),
      totalAudioSeconds: Number(byUsers.reduce((acc, r) => acc + r.audioSeconds, 0).toFixed(2)),
      totalTextCostRub: Number(byUsers.reduce((acc, r) => acc + r.textCostRub, 0).toFixed(4)),
      totalVoiceCostRub: Number(byUsers.reduce((acc, r) => acc + r.voiceCostRub, 0).toFixed(4)),
      totalCostRub: Number(byUsers.reduce((acc, r) => acc + r.costRub, 0).toFixed(4)),
      byUsers,
      byDays,
    };
  }
}
