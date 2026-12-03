import { createUnionType } from '@nestjs/graphql';
import { EntrepreneurCertificateDTO, IndividualCertificateDTO, OrganizationCertificateDTO } from './certificates.dto';

/** Сертификат любого вида. */
export type CertificateDTO = IndividualCertificateDTO | EntrepreneurCertificateDTO | OrganizationCertificateDTO;

/**
 * Объединение сертификатов. Федерация сводит одноимённые объединения
 * подграфов по составу членов; состав здесь один для ядра и приложений.
 */
export const UserCertificateUnion = createUnionType({
  name: 'UserCertificateUnion',
  description: 'Объединение сертификатов пользователей (сокращенная информация)',
  types: () => [IndividualCertificateDTO, EntrepreneurCertificateDTO, OrganizationCertificateDTO] as const,
  resolveType(value) {
    if (IndividualCertificateDTO.isTypeOf(value)) {
      return IndividualCertificateDTO;
    } else if (OrganizationCertificateDTO.isTypeOf(value)) {
      return OrganizationCertificateDTO;
    } else {
      return EntrepreneurCertificateDTO;
    }
  },
});
