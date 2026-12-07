/**
 * Подпись документа без окна стола (04.12.2026, 487-46, слово владельца).
 *
 * Приложение в рамке подписывает документ командой моста `sign`, и стол
 * показывает окно «Подпись документа». Приложениям, которые сами показывают
 * документ и берут согласие пайщика на своём экране (оферта с галочкой,
 * корзина, акты «Стола заказов»), окно повторяет согласие второй раз.
 *
 * Право рамки `documents.sign` из манифеста (председатель видит его в
 * согласии при установке) снимает окно, но только для документов, шаблон
 * которых в реестре шаблонов кооператива принадлежит этому пакету. Документ
 * ядра или другого приложения стол показывает в окне всегда. Текст документа
 * в обоих случаях стол берёт у ядра по хэшу.
 *
 * Владельца шаблона называет реестр, а не заявка пакета (07.12.2026, находка
 * Я2 аудита каталога): пакет мог записать в заявку номер шаблона ядра, реестр
 * такое объявление отклонял, а подпись сверялась с заявкой и проходила без окна.
 */
import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_DECLARATION_PORT, DOCUMENT_PORT, type IDocumentDeclarationPort, type IDocumentPort } from '@coopenomics/innercoop';
import { AppFrameCapabilitiesService, SILENT_SIGN_FRAME_CAPABILITY } from './app-frame-capabilities.service';
import { heirExtensionOf } from './heir-extensions.catalog';

@Injectable()
export class AppSilentSignService {
  constructor(
    private readonly frameCapabilities: AppFrameCapabilitiesService,
    @Inject(DOCUMENT_DECLARATION_PORT) private readonly declarations: IDocumentDeclarationPort,
    @Inject(DOCUMENT_PORT) private readonly documents: IDocumentPort,
  ) {}

  /**
   * Можно ли столу подписать документ пакета без окна: у пакета право
   * `documents.sign`, документ сформировало ядро, и реестр шаблонов называет
   * владельцем шаблона этот пакет. Любое сомнение — окно.
   */
  async allowed(packageId: string, hash: string): Promise<boolean> {
    const capabilities = await this.frameCapabilities.capabilitiesOf(packageId);
    if (!capabilities.includes(SILENT_SIGN_FRAME_CAPABILITY)) return false;
    const extension = heirExtensionOf(packageId);
    if (!extension) return false;
    const document = await this.documents.getByHash(hash);
    const registryId = Number(document?.meta?.registry_id);
    if (!Number.isInteger(registryId)) return false;
    return (await this.declarations.ownerOf(registryId)) === extension;
  }
}
