import type { Cooperative } from 'cooptypes';
import type { ChainDocumentFields } from '@coopenomics/extension-sdk/graphql';

/**
 * Подпись и подписанный документ на вход — общие входы схемы платформы
 * (`@coopenomics/extension-sdk/graphql`).
 */
export { SignatureInfoInputDTO, SignedDigitalDocumentInputDTO } from '@coopenomics/extension-sdk/graphql';

// `toDocument()` отдаёт документ в форме цепи; совпадение с типом цепи
// проверяется здесь: SDK от `cooptypes` не зависит.
const _chainDocumentMatch: Cooperative.Document.IChainDocument2 = {} as ChainDocumentFields;
void _chainDocumentMatch;
