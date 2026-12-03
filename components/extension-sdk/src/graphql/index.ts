/**
 * Общие типы схемы платформы: документ, подпись, сертификат подписанта,
 * транзакция, пагинация и перечисления к ним.
 *
 * Оркестратор сводит подграф ядра и подграфы приложений в одну схему
 * (федерация Apollo 2). Одноимённый выходной тип в двух подграфах федерация
 * сводит, только если оба подграфа пометили его `@shareable` и поля совпадают
 * по типам. Иначе подграф приложения исключается из схемы, и каждый его
 * запрос получает ошибку (03.12.2026, первая установка «Кооперативного
 * участка»). Поэтому эти типы объявлены один раз — здесь: ядро получает их
 * через `@coopenomics/extension-kit`, приложение — из этого подпути, и схема у
 * обоих совпадает по построению.
 *
 * Входные типы федерация сводит пересечением полей: одноимённый вход
 * приложения с другим набором полей срезал бы поля у входа ядра. Общие входы
 * поэтому тоже объявлены здесь.
 *
 * Подпуть требует `class-validator`, `class-transformer` и `graphql-type-json`
 * одним экземпляром с приложением (peer-зависимости): две копии
 * `graphql-type-json` дали бы два скаляра `JSON`, две копии `class-validator`
 * — проверку входа, которую ValidationPipe не видит.
 */
export { LangType } from './lang-type.enum';
export { AccountType } from './account-type.enum';
export { validationMessage, type ValidationMessageParams } from './validation-message';
export {
  GeneratedDocumentDTO,
  type GeneratedDocumentFields,
} from './generated-document.dto';
export { SignatureInfoDTO, SignedDigitalDocumentDTO } from './signed-digital-document.dto';
export { DocumentAggregateDTO } from './document-aggregate.dto';
export { TransactionDTO } from './transaction.dto';
export {
  SignatureInfoInputDTO,
  SignedDigitalDocumentInputDTO,
  type ChainDocumentFields,
} from './signed-digital-document-input.dto';
export { MetaDocumentInputDTO } from './meta-document-input.dto';
export { GenerateMetaDocumentInputDTO } from './generate-meta-document-input.dto';
export { GenerateDocumentInputDTO } from './generate-document-input.dto';
export { GenerateDocumentOptionsInputDTO } from './generate-document-options-input.dto';
export {
  PaginationInputDTO,
  PaginationResult,
  createPaginationResult,
  SORT_FIELD_PATTERN,
  SORT_ORDERS,
} from './pagination.dto';
export {
  RepresentedByCertificateDTO,
  IndividualCertificateDTO,
  EntrepreneurCertificateDTO,
  OrganizationCertificateDTO,
  type RepresentedByCertificateFields,
  type IndividualCertificateFields,
  type EntrepreneurCertificateFields,
  type OrganizationCertificateFields,
  type CertificateFields,
} from './certificates.dto';
export { UserCertificateUnion, type CertificateDTO } from './user-certificate.union';
export { SignerCertificateResolver } from './signer-certificate.resolver';
export { buildSubgraphSdl, collectResolvers, printSubgraphSdl } from './subgraph-sdl';
