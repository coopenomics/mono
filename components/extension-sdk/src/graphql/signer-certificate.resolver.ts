import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { SignatureInfoDTO } from './signed-digital-document.dto';
import {
  EntrepreneurCertificateDTO,
  IndividualCertificateDTO,
  OrganizationCertificateDTO,
  type CertificateFields,
} from './certificates.dto';
import { UserCertificateUnion, type CertificateDTO } from './user-certificate.union';

/**
 * Сертификат подписанта — кто скрывается за учётным именем в подписи.
 *
 * Данные уже лежат на объекте подписи: их кладёт ядро при сборке агрегата
 * документа, порт `document` передаёт их приложению, а типы подписи переносят
 * подписи не пересобирая. Резолвер только приводит сертификат к члену
 * объединения — лениво, когда поле запросили.
 *
 * Резолвер один для ядра и приложений: поле `SignatureInfo.signer_certificate`
 * есть в каждом подграфе, который отдаёт подписи, иначе федерация не сведёт
 * схему. Приложение подключает его провайдером своего модуля.
 */
@Resolver(() => SignatureInfoDTO)
export class SignerCertificateResolver {
  @ResolveField(() => UserCertificateUnion, {
    nullable: true,
    description: 'Сертификат подписанта (сокращенная информация)',
  })
  signer_certificate(@Parent() signature: SignatureInfoDTO): CertificateDTO | null {
    const cert = (signature as { signer_certificate?: CertificateFields | null })?.signer_certificate;
    return SignerCertificateResolver.toDTO(cert);
  }

  /**
   * Вид сертификата определяется по составу полей, а не по `type`: доменный
   * объект ядро составляет из разных источников, и `type` там не всегда заполнен.
   */
  static toDTO(cert: CertificateFields | null | undefined): CertificateDTO | null {
    if (!cert) return null;
    if ('inn' in cert && 'ogrn' in cert && 'short_name' in cert) {
      return new OrganizationCertificateDTO(cert);
    }
    if ('inn' in cert && 'first_name' in cert && 'last_name' in cert) {
      return new EntrepreneurCertificateDTO(cert);
    }
    if ('first_name' in cert && 'last_name' in cert) {
      return new IndividualCertificateDTO(cert);
    }
    return null;
  }
}
