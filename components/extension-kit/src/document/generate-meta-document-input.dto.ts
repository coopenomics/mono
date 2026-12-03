import type { IGenerate } from '@coopenomics/docs-templates';
import type { GenerateMetaDocumentInputDTO } from '@coopenomics/extension-sdk/graphql';

/** Запрос на формирование документа — общий вход схемы платформы (`@coopenomics/extension-sdk/graphql`). */
export { GenerateMetaDocumentInputDTO } from '@coopenomics/extension-sdk/graphql';

// Совпадение входа с контрактом шаблонов: SDK от пакета шаблонов не зависит.
const _generateMatch: IGenerate = {} as GenerateMetaDocumentInputDTO;
void _generateMatch;
