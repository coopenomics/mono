import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DomainError } from '@coopenomics/extension-kit';
import type { IAppBranchCardPort, InnerAppBranchCardInput } from '@coopenomics/innercoop';
import { BRANCH_BLOCKCHAIN_PORT, BranchBlockchainPort } from '~/domain/branch/interfaces/branch-blockchain.port';
import { ORGANIZATION_REPOSITORY, OrganizationRepository } from '~/domain/common/repositories/organization.repository';
import { INDIVIDUAL_REPOSITORY, IndividualRepository } from '~/domain/common/repositories/individual.repository';
import { PAYMENT_METHOD_REPOSITORY, PaymentMethodRepository } from '~/domain/common/repositories/payment-method.repository';
import { IndividualDomainEntity } from '~/domain/branch/entities/individual-domain.entity';
import { OrganizationDomainEntity } from '~/domain/branch/entities/organization-domain.entity';
import { PaymentMethodDomainEntity } from '~/domain/payment-method/entities/method-domain.entity';
import { t } from '~/i18n';

/** Пакеты, которым ядро создаёт и отдаёт карточки участков. */
export const BRANCH_CARD_PACKAGES: ReadonlySet<string> = new Set(['@voskhod/ku']);

/** Имя аккаунта цепи. */
const ACCOUNT_NAME = /^[a-z1-5.]{1,12}$/;
/** Дата ДД.ММ.ГГГГ. */
const RU_DATE = /^\d{2}\.\d{2}\.\d{4}$/;
/** Предел длины текстовых полей карточки. */
const FIELD_MAX = 512;

/** Поля карточки участка, которые отличают её от карточки кооператива. */
export interface BranchCardFields {
  short_name: string;
  full_name: string;
  fact_address?: string;
  email?: string;
  phone?: string;
  /** Прочие поля заявления председателя (`createBranch`) — поверх реквизитов кооператива. */
  [field: string]: unknown;
}

/**
 * Карточка организации кооперативного участка. Участок действует от имени
 * кооператива: карточка наследует реквизиты кооператива, представитель —
 * председатель участка, банковские реквизиты — реквизиты кооператива.
 *
 * Одна сборка на два пути: участок, созданный председателем совета
 * (`createBranch`), и участок, учреждённый собранием в приложении
 * «Кооперативный участок» (удалённый порт `branchCard.create`).
 */
@Injectable()
export class BranchCardService implements Pick<IAppBranchCardPort, 'create'> {
  private readonly logger = new Logger(BranchCardService.name);

  constructor(
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizationRepository: OrganizationRepository,
    @Inject(INDIVIDUAL_REPOSITORY) private readonly individualRepository: IndividualRepository,
    @Inject(PAYMENT_METHOD_REPOSITORY) private readonly paymentMethodRepository: PaymentMethodRepository,
    @Inject(BRANCH_BLOCKCHAIN_PORT) private readonly branchBlockchainPort: BranchBlockchainPort
  ) {}

  /**
   * Собирает и сохраняет карточку участка и его банковские реквизиты.
   *
   * @throws DomainError `BRANCH_NOT_FOUND` — нет карточки кооператива.
   */
  async createCard(coopname: string, braname: string, trusteeUsername: string, fields: BranchCardFields, basedOn: string): Promise<void> {
    const cooperative = await this.organizationRepository.findByUsername(coopname);
    if (!cooperative) throw DomainError.badRequest('BRANCH_NOT_FOUND');

    const trustee = new IndividualDomainEntity(await this.individualRepository.findByUsername(trusteeUsername));

    await this.organizationRepository.create(
      new OrganizationDomainEntity({
        ...cooperative,
        ...fields,
        represented_by: {
          first_name: trustee.first_name,
          last_name: trustee.last_name,
          middle_name: trustee.middle_name,
          based_on: basedOn,
          position: t('branch.card.chairmanPosition'),
        },
        username: braname,
      } as ConstructorParameters<typeof OrganizationDomainEntity>[0])
    );

    const cooperativeBank = await this.paymentMethodRepository.get({
      username: coopname,
      method_type: 'bank_transfer',
      is_default: true,
    });

    await this.paymentMethodRepository.save(
      new PaymentMethodDomainEntity({
        username: braname,
        method_id: randomUUID().toString(),
        method_type: 'bank_transfer',
        data: cooperativeBank.data,
        is_default: true,
      })
    );
  }

  /**
   * Карточка участка, учреждённого собранием (решение владельца 03.12.2026,
   * 487-43). Ядро сверяет участок и председателя с цепью; название, адрес и
   * контакты — из решения собрания, которое знает приложение. Повтор события
   * карточку не перезаписывает.
   *
   * @throws DomainError `BRANCH_CARD_PACKAGE_NOT_ALLOWED`, `BRANCH_CARD_INPUT_INVALID`,
   *   `BRANCH_CARD_BRANCH_NOT_IN_CHAIN`, `BRANCH_CARD_CHAIRMAN_MISMATCH`.
   */
  async create(packageId: string, coopname: string, input: InnerAppBranchCardInput): Promise<boolean> {
    if (!BRANCH_CARD_PACKAGES.has(packageId)) {
      throw DomainError.forbidden('BRANCH_CARD_PACKAGE_NOT_ALLOWED', { package_id: packageId });
    }
    const card = validInput(input);

    const branch = await this.branchBlockchainPort.getBranch(coopname, card.braname);
    if (!branch) throw DomainError.badRequest('BRANCH_CARD_BRANCH_NOT_IN_CHAIN', { braname: card.braname });
    if (String(branch.trustee) !== card.chairman) {
      throw DomainError.badRequest('BRANCH_CARD_CHAIRMAN_MISMATCH', { braname: card.braname });
    }

    const existing = await this.organizationRepository.findByUsername(card.braname).catch(() => null);
    if (existing) return false;

    const cooperative = await this.organizationRepository.findByUsername(coopname);
    if (!cooperative) throw DomainError.badRequest('BRANCH_NOT_FOUND');

    const branchName = card.branch_name || card.braname;
    // Карточка наследует реквизиты кооператива, а имя, адрес и контакты берёт
    // из решения собрания: почту и телефон участка задал учредитель при
    // открытии голосования, и именно их показывает страница участка.
    await this.createCard(
      coopname,
      card.braname,
      card.chairman,
      {
        short_name: t('branch.card.shortNameTemplate', { branchName }),
        full_name: t('branch.card.fullNameTemplate', { branchName }),
        fact_address: card.address,
        email: card.email || cooperative.email,
        phone: card.phone || cooperative.phone,
      },
      t('branch.card.basedOnTemplate', { date: card.based_on_date || new Date().toLocaleDateString('ru-RU') })
    );
    this.logger.log(`создана карточка участка ${card.braname} («${branchName}») по запросу ${packageId}`);
    return true;
  }
}

/** Вход приложения: имена аккаунтов, строки в пределах длины, дата ДД.ММ.ГГГГ. */
function validInput(input: InnerAppBranchCardInput): Required<InnerAppBranchCardInput> {
  const text = (value: unknown): string | null => (value == null ? '' : typeof value === 'string' && value.length <= FIELD_MAX ? value.trim() : null);
  const braname = input?.braname;
  const chairman = input?.chairman;
  const fields = {
    branch_name: text(input?.branch_name),
    address: text(input?.address),
    email: text(input?.email),
    phone: text(input?.phone),
    based_on_date: text(input?.based_on_date),
  };
  const invalid =
    typeof braname !== 'string' ||
    !ACCOUNT_NAME.test(braname) ||
    typeof chairman !== 'string' ||
    !ACCOUNT_NAME.test(chairman) ||
    Object.values(fields).some((value) => value === null) ||
    (fields.based_on_date !== '' && !RU_DATE.test(fields.based_on_date as string));
  if (invalid) throw DomainError.badRequest('BRANCH_CARD_INPUT_INVALID');
  return { braname, chairman, ...(fields as Record<keyof typeof fields, string>) };
}
