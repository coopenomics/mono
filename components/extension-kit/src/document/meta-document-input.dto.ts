import type { IMetaDocument } from '@coopenomics/docs-templates';
import type { MetaDocumentInputDTO } from '@coopenomics/extension-sdk/graphql';

/** Метаданные документа на вход — общий вход схемы платформы (`@coopenomics/extension-sdk/graphql`). */
export { MetaDocumentInputDTO } from '@coopenomics/extension-sdk/graphql';

// Совпадение входа с контрактом шаблонов: SDK от пакета шаблонов не зависит.
const _metaMatch: IMetaDocument = {} as MetaDocumentInputDTO;
void _metaMatch;
