import { Body, Controller, Get, HttpCode, Inject, Post, Put, Query } from '@nestjs/common';
import {
  DOCUMENT_PORT,
  type IDocumentPort,
  type InnerCountersignOptions,
  type InnerDocumentPeerRef,
} from '@coopenomics/innercoop';
import {
  FEDERATION_CLEARING_PORT,
  FEDERATION_ROUTE_PORT,
  FEDERATION_SYNC_PORT,
  IntercoopChangeOp,
  type FederationCommitInput,
  type FederationReleaseInput,
  type FederationReserveInput,
  type FederationSendCommandInput,
  type GetConversionRateInput,
  type GetEdgeBalanceInput,
  type IFederationClearingPort,
  type IFederationRoutePort,
  type IFederationSyncPort,
  type ListFederationPeersInput,
  type RecordObligationInput,
} from '@coopenomics/intercoop';
import { ProbeDatabaseService } from './probe-database.service';

const APP_NAME = 'interprobe';
const DTO_VERSION = '1.0';
const COOPNAME = (process.env.COOPNAME ?? 'unknown').toLowerCase();

/**
 * Контроллер стендового управления `@coopenomics/intercoop-probe` (`/public/probe/*`).
 * Вызывается через `orchestrator` (`AppPublicForwarder`) — контейнер не открывает портов наружу
 * и работает строго через `core-ports` (3 порта `@coopenomics/intercoop` + `DOCUMENT_PORT`, NFR11).
 */
@Controller('public/probe')
export class ProbePublicController {
  constructor(
    private readonly db: ProbeDatabaseService,
    @Inject(FEDERATION_SYNC_PORT) private readonly syncPort: IFederationSyncPort,
    @Inject(FEDERATION_ROUTE_PORT) private readonly routePort: IFederationRoutePort,
    @Inject(FEDERATION_CLEARING_PORT) private readonly clearingPort: IFederationClearingPort,
    @Inject(DOCUMENT_PORT) private readonly documentPort: IDocumentPort,
  ) {}

  @Post('items')
  @HttpCode(200)
  async publishItem(
    @Body()
    body: {
      item_key: string;
      origin_chain_id: string;
      title: string;
      category?: string;
      price_amount: string;
      price_unit?: string;
      available_qty: number;
      op?: IntercoopChangeOp;
    },
  ) {
    const publishedAt = new Date().toISOString();
    const category = (body.category ?? 'general').toLowerCase();
    const unit = (body.price_unit ?? 'RUB').toUpperCase();
    const op = body.op ?? IntercoopChangeOp.UPSERT;

    if (op === IntercoopChangeOp.DELETE) {
      await this.db.deleteItem(body.item_key);
    } else {
      await this.db.upsertItem({
        item_key: body.item_key,
        origin_chain_id: body.origin_chain_id,
        origin_coop: COOPNAME,
        title: body.title,
        category,
        price_amount: body.price_amount,
        price_unit: unit,
        available_qty: body.available_qty,
        is_local: true,
        published_at: publishedAt,
      });
    }

    const published = await this.syncPort.publishChange({
      app: APP_NAME,
      entity_type: 'probe_item',
      entity_key: body.item_key,
      op,
      dto_version: DTO_VERSION,
      payload: {
        item_key: body.item_key,
        title: body.title,
        category,
        price_amount: body.price_amount,
        price_unit: unit,
        available_qty: body.available_qty,
        published_at: publishedAt,
      },
    });

    return { item_key: body.item_key, published_at: publishedAt, sync: published };
  }

  @Get('items')
  async listRawItems() {
    return { items: await this.db.listItems(false) };
  }

  /** Витрина кооператива с локальной фильтрацией категорий (FR18). */
  @Get('showcase')
  async listShowcase() {
    const [items, blockedCategories] = await Promise.all([
      this.db.listItems(true),
      this.db.getBlockedCategories(),
    ]);
    return { items, blocked_categories: blockedCategories };
  }

  @Put('filter')
  async updateFilter(@Body() body: { blocked_categories?: string[] }) {
    const blocked = await this.db.setBlockedCategories(body.blocked_categories ?? []);
    return { blocked_categories: blocked };
  }

  @Get('filter')
  async getFilter() {
    return { blocked_categories: await this.db.getBlockedCategories() };
  }

  @Post('peers')
  @HttpCode(200)
  async listPeers(@Body() body: ListFederationPeersInput) {
    return { peers: await this.syncPort.listPeers(body ?? {}) };
  }

  @Post('reserve')
  @HttpCode(200)
  async reserve(@Body() body: Omit<FederationReserveInput, 'app'>) {
    return this.routePort.reserve({ ...body, app: APP_NAME });
  }

  @Post('commit')
  @HttpCode(200)
  async commit(@Body() body: Omit<FederationCommitInput, 'app'>) {
    return this.routePort.commit({ ...body, app: APP_NAME });
  }

  @Post('release')
  @HttpCode(200)
  async release(@Body() body: Omit<FederationReleaseInput, 'app'>) {
    return this.routePort.release({ ...body, app: APP_NAME });
  }

  @Post('command')
  @HttpCode(200)
  async sendCommand(@Body() body: Omit<FederationSendCommandInput, 'app'>) {
    return this.routePort.sendCommand({ ...body, app: APP_NAME });
  }

  @Post('clearing/record')
  @HttpCode(200)
  async recordObligation(@Body() body: Omit<RecordObligationInput, 'app'>) {
    return this.clearingPort.recordObligation({ ...body, app: APP_NAME });
  }

  @Post('clearing/balance')
  @HttpCode(200)
  async getEdgeBalance(@Body() body: GetEdgeBalanceInput) {
    return this.clearingPort.getEdgeBalance(body);
  }

  @Post('clearing/rate')
  @HttpCode(200)
  async getConversionRate(@Body() body: GetConversionRateInput) {
    return this.clearingPort.getConversionRate(body);
  }

  @Post('documents/fetch')
  @HttpCode(200)
  async fetchFromPeer(@Body() body: { peer: InnerDocumentPeerRef; doc_hash: string }) {
    if (!this.documentPort.fetchFromPeer) {
      throw new Error('DOCUMENT_PORT.fetchFromPeer is unavailable');
    }
    return this.documentPort.fetchFromPeer(body.peer, body.doc_hash);
  }

  @Post('documents/countersign')
  @HttpCode(200)
  async countersign(@Body() body: { doc_hash: string; options?: InnerCountersignOptions }) {
    if (!this.documentPort.countersignAsCoop) {
      throw new Error('DOCUMENT_PORT.countersignAsCoop is unavailable');
    }
    return this.documentPort.countersignAsCoop(body.doc_hash, body.options);
  }

  @Get('events')
  async listEvents(@Query('kind') kind?: string) {
    return { events: await this.db.listEvents(kind || undefined) };
  }

  @Get('holds')
  async listHolds() {
    return { holds: await this.db.listHolds() };
  }

  /**
   * Самопроверка изоляции контейнера (NFR11):
   * 1. В окружении контейнера 0 приватных ключей (`PVT_K1_`, WIF `5K...`, `SERVER_SECRET`, `JWT_SECRET`).
   * 2. Прямые сетевые попытки до чужих узлов федерации блокируются сетевой изоляцией `internal: true`.
   */
  @Post('isolation')
  @HttpCode(200)
  async checkIsolation(@Body() body: { probe_urls?: string[] }) {
    const forbiddenEnvHits: string[] = [];
    for (const [key, value] of Object.entries(process.env)) {
      if (!value) continue;
      if (
        key === 'SERVER_SECRET' ||
        key === 'JWT_SECRET' ||
        key.includes('WIF') ||
        key.includes('VAULT') ||
        /^PVT_K1_/.test(value) ||
        /^5[HJK][1-9A-HJ-NP-Za-km-z]{49}$/.test(value)
      ) {
        forbiddenEnvHits.push(key);
      }
    }

    const networkChecks: Array<{ url: string; reachable: boolean; error: string | null }> = [];
    for (const url of body.probe_urls ?? []) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        networkChecks.push({ url, reachable: true, error: `HTTP ${res.status}` });
      } catch (err) {
        networkChecks.push({
          url,
          reachable: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      coopname: COOPNAME,
      forbidden_env_hits: forbiddenEnvHits,
      network_checks: networkChecks,
      direct_external_connections_blocked: networkChecks.every((c) => !c.reachable),
    };
  }
}
