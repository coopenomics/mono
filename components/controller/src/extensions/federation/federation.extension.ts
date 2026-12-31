import { Inject, Injectable } from '@nestjs/common';
import {
  BaseExtensionModule,
  EXTENSION_REPOSITORY,
  type ExtensionDomainEntity,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import {
  DOCUMENT_DECLARATION_PORT,
  LOGGER_PORT,
  type IDocumentDeclarationPort,
  type ILoggerPort,
} from '@coopenomics/innercoop';
import { z } from 'zod';
import {
  FEDERATION_DOCUMENT_DECLARATIONS,
  FEDERATION_EXTENSION_NAME,
} from './federation.declarations';

export const Schema = z.object({});
export type IConfig = z.infer<typeof Schema>;
export const defaultConfig: IConfig = {};

/**
 * Встроенное приложение ядра «Федерация» (FR1).
 *
 * Не устанавливается по умолчанию (`defaults` отсутствует в `AppRegistry`):
 * председатель подключает приложение из каталога «Приложения» и получает
 * рабочий стол «Федерация» для управления связями, графом и сверками.
 */
@Injectable()
export class FederationExtension extends BaseExtensionModule {
  readonly name = FEDERATION_EXTENSION_NAME;
  extension!: ExtensionDomainEntity<IConfig>;
  public configSchemas = Schema;
  public defaultConfig = defaultConfig;

  constructor(
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository,
    @Inject(DOCUMENT_DECLARATION_PORT)
    private readonly documentDeclarations: IDocumentDeclarationPort,
    @Inject(LOGGER_PORT)
    private readonly logger: ILoggerPort,
  ) {
    super();
    this.logger.setContext(FederationExtension.name);
  }

  async initialize(): Promise<void> {
    const extensionData = await this.extensionRepository.findByName(this.name);
    if (extensionData) {
      this.extension = extensionData;
    }

    if (FEDERATION_DOCUMENT_DECLARATIONS.length > 0) {
      await this.documentDeclarations.registerDocuments([...FEDERATION_DOCUMENT_DECLARATIONS]);
    }

    this.logger.info(
      `Расширение «${this.name}» инициализировано (объявлено шаблонов документов: ${FEDERATION_DOCUMENT_DECLARATIONS.length})`,
    );
  }
}
