import { Controller, Get, Header, Inject, Optional, UseFilters } from '@nestjs/common';
import {
  GENESIS_LEDGER_HASH,
  IntercoopManifestMode,
  type WellKnownIntercoopDescriptor,
  type WellKnownOrganizationMeta,
} from '@coopenomics/intercoop';
import { wellKnownIntercoopDescriptorSchema } from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import {
  ORGANIZATION_REPOSITORY,
  type OrganizationRepository,
} from '~/domain/common/repositories/organization.repository';
import { VARS_REPOSITORY, type VarsRepository } from '~/domain/common/repositories/vars.repository';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  INTERCOOP_APPS_CATALOG_PORT,
  type IIntercoopAppsCatalogPort,
} from '../ports/intercoop-apps-catalog.port';
import { CompatibilityManifestService } from '../services/compatibility-manifest.service';

/**
 * Замороженный с v1 динамический эндпоинт discovery узла кооператива:
 * `GET /.well-known/coopenomics-intercoop.json` (FR2, NFR17).
 *
 * Отдаёт только публичные параметры узла, перечень федеративных приложений и
 * публичные реквизиты юридического лица кооператива — без ПДн физлиц.
 */
@Controller('.well-known')
@UseFilters(IntercoopExceptionFilter)
export class WellKnownController {
  constructor(
    private readonly manifestService: CompatibilityManifestService,
    @Optional()
    @Inject(INTERCOOP_APPS_CATALOG_PORT)
    private readonly appsCatalog: IIntercoopAppsCatalogPort | null = null,
    @Optional()
    @Inject(ORGANIZATION_REPOSITORY)
    private readonly organizationRepo: OrganizationRepository | null = null,
    @Optional()
    @Inject(VARS_REPOSITORY)
    private readonly varsRepo: VarsRepository | null = null,
  ) {}

  @Get('coopenomics-intercoop.json')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  async getDescriptor(): Promise<WellKnownIntercoopDescriptor> {
    const activeManifest = await this.manifestService.getActiveAnoManifest();
    const apps = this.appsCatalog?.listFederationApps() ?? [];
    const organization = await this.loadPublicOrganizationMeta();

    const descriptor: WellKnownIntercoopDescriptor = {
      protocol_min: config.intercoop.protocol_min,
      protocol_max: config.intercoop.protocol_max,
      chain_id: config.blockchain.id.toLowerCase(),
      account: config.coopname.toLowerCase(),
      public_rpc_url: config.intercoop.public_rpc_url,
      api_base_url: config.intercoop.public_url,
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: activeManifest?.manifest_hash ?? GENESIS_LEDGER_HASH,
      apps,
      ...(organization ? { organization } : {}),
    };

    return wellKnownIntercoopDescriptorSchema.parse(descriptor);
  }

  private async loadPublicOrganizationMeta(): Promise<WellKnownOrganizationMeta | undefined> {
    const meta = await this.readOrganizationCardMeta();
    if (!meta.short_name) {
      const fallbackName = await this.readFallbackCoopName();
      if (fallbackName) meta.short_name = fallbackName;
    }
    return Object.keys(meta).length > 0 ? meta : undefined;
  }

  private async readOrganizationCardMeta(): Promise<WellKnownOrganizationMeta> {
    if (!this.organizationRepo) return {};
    try {
      const org = await this.organizationRepo.findByUsername(config.coopname);
      if (!org) return {};
      return {
        ...(org.short_name ? { short_name: org.short_name } : {}),
        ...(org.full_name ? { full_name: org.full_name } : {}),
        ...(org.country ? { country: org.country } : {}),
        ...(org.details?.inn ? { inn: org.details.inn } : {}),
        ...(org.details?.ogrn ? { ogrn: org.details.ogrn } : {}),
      };
    } catch {
      return {};
    }
  }

  private async readFallbackCoopName(): Promise<string | null> {
    if (!this.varsRepo) return null;
    try {
      const vars = await this.varsRepo.get();
      return vars?.name ?? null;
    } catch {
      return null;
    }
  }
}
