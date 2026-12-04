/**
 * Подпись документа без окна стола (04.12.2026, 487-46, слово владельца).
 *
 * Приложение в рамке подписывает документ командой моста `sign`, и стол
 * показывает окно «Подпись документа». Приложениям, которые сами показывают
 * документ и берут согласие пайщика на своём экране (оферта с галочкой,
 * корзина, акты «Стола заказов»), окно повторяет согласие второй раз.
 *
 * Право рамки `documents.sign` из манифеста (председатель видит его в
 * согласии при установке) снимает окно, но только для документов, которые
 * пакет сам объявил в реестре документов кооператива (`coreRegistries.
 * documents` заявки). Документ ядра или другого приложения стол показывает в
 * окне всегда. Текст документа в обоих случаях стол берёт у ядра по хэшу.
 */
import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_PORT, type IDocumentPort } from '@coopenomics/innercoop';
import type { TableStore } from '@coopenomics/extension-kit';
import { APP_PORT_GRANT_STORE } from '../../infrastructure/database/apps-catalog-proxy-stores';
import type { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import { AppFrameCapabilitiesService, SILENT_SIGN_FRAME_CAPABILITY } from './app-frame-capabilities.service';
import { parseAppRegistries } from './app-registries.service';

@Injectable()
export class AppSilentSignService {
  constructor(
    private readonly frameCapabilities: AppFrameCapabilitiesService,
    @Inject(APP_PORT_GRANT_STORE) private readonly grants: TableStore<AppPortGrantRecord>,
    @Inject(DOCUMENT_PORT) private readonly documents: IDocumentPort,
  ) {}

  /**
   * Можно ли столу подписать документ пакета без окна: у пакета право
   * `documents.sign`, документ сформировало ядро, и его шаблон пакет объявил
   * своим. Любое сомнение — окно.
   */
  async allowed(packageId: string, hash: string): Promise<boolean> {
    const capabilities = await this.frameCapabilities.capabilitiesOf(packageId);
    if (!capabilities.includes(SILENT_SIGN_FRAME_CAPABILITY)) return false;
    const document = await this.documents.getByHash(hash);
    const registryId = Number(document?.meta?.registry_id);
    if (!Number.isInteger(registryId)) return false;
    const grant = await this.grants.findOne({ packageId });
    const declared = parseAppRegistries(grant?.registries)?.documents ?? [];
    return declared.some((d) => d.registry_id === registryId);
  }
}
