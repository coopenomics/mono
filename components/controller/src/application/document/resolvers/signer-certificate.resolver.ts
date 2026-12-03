/**
 * Сертификат подписанта под подписью документа. Резолвер общий для ядра и
 * приложений и объявлен в SDK (`@coopenomics/extension-sdk/graphql`): поле
 * `SignatureInfo.signer_certificate` одинаково в каждом подграфе, который отдаёт
 * подписи.
 */
export { SignerCertificateResolver } from '@coopenomics/extension-kit';
