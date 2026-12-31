import type { InnerDocumentDeclaration } from '@coopenomics/innercoop';

/**
 * Имя встроенного приложения ядра «Федерация» в реестре расширений и документов.
 */
export const FEDERATION_EXTENSION_NAME = 'federation' as const;

/**
 * Декларации шаблонов документов Федерации для реестра кооператива
 * (`DOCUMENT_DECLARATION_PORT`).
 *
 * После публикации юридических шаблонов в `@coopenomics/docs-templates`
 * (повестки Совета `iclink`, `icpause`, `icresume`, `icsuspend`, Соглашение
 * о федерации, двусторонний Акт сверки и документ зачёта — задача 99D-9)
 * их записи добавляются в этот массив без изменения логики `FederationExtension`.
 */
export const FEDERATION_DOCUMENT_DECLARATIONS: readonly InnerDocumentDeclaration[] = [];
