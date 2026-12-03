import type { IGenerationOptions } from '@coopenomics/docs-templates';
import type { GenerateDocumentOptionsInputDTO } from '@coopenomics/extension-sdk/graphql';

/** Параметры формирования документа — общий вход схемы платформы (`@coopenomics/extension-sdk/graphql`). */
export { GenerateDocumentOptionsInputDTO } from '@coopenomics/extension-sdk/graphql';

// Совпадение входа с контрактом шаблонов: SDK от пакета шаблонов не зависит.
const _optionsMatch: IGenerationOptions = {} as GenerateDocumentOptionsInputDTO;
void _optionsMatch;
