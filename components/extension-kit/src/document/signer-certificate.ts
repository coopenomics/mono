/**
 * Сертификат подписанта, объединение сертификатов, их резолвер и перечисление
 * типа аккаунта в схеме — общие типы схемы платформы, объявлены в SDK
 * (`@coopenomics/extension-sdk/graphql`). Ядро получает их через каркас.
 */
export {
  AccountType,
  RepresentedByCertificateDTO,
  IndividualCertificateDTO,
  EntrepreneurCertificateDTO,
  OrganizationCertificateDTO,
  UserCertificateUnion,
  SignerCertificateResolver,
  type CertificateDTO,
  type CertificateFields,
} from '@coopenomics/extension-sdk/graphql';
