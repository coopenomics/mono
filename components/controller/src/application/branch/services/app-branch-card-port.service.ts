import { Injectable } from '@nestjs/common';
import type { IAppBranchCardPort, InnerAppBranchCard, InnerAppBranchCardInput } from '@coopenomics/innercoop';
import { DomainError } from '@coopenomics/extension-kit';
import { BranchDTO } from '../dto/branch.dto';
import { BranchInteractor } from '../use-cases/branch.interactor';
import { BRANCH_CARD_PACKAGES, BranchCardService } from './branch-card.service';

/**
 * Поля открытой карточки участка — тот же набор, что берёт селектор пайщика
 * в SDK (`branchSelectorForUsers`). Имена председателя и доверенных и белый
 * список приватного участка в набор не входят: они под правом совета.
 */
const PUBLIC_BRANCH_FIELDS = [
  'coopname',
  'braname',
  'city',
  'country',
  'details',
  'email',
  'fact_address',
  'full_address',
  'full_name',
  'phone',
  'represented_by',
  'short_name',
  'bank_account',
  'type',
  'trustee_certificate',
  'trusted_certificates',
  'participants_count',
  'is_private',
  'is_available',
] as const;

/**
 * Порт карточек участков для приложения «Кооперативный участок»: создание
 * карточки по решению собрания и открытый список участков. Отдельный класс:
 * сборщик карточки нужен интерактору участков, а список берёт у интерактора —
 * в одном классе зависимости замкнулись бы.
 */
@Injectable()
export class AppBranchCardPortService implements IAppBranchCardPort {
  constructor(
    private readonly branchCard: BranchCardService,
    private readonly branchInteractor: BranchInteractor
  ) {}

  create(packageId: string, coopname: string, input: InnerAppBranchCardInput): Promise<boolean> {
    return this.branchCard.create(packageId, coopname, input);
  }

  /**
   * Открытые карточки участков. Доступность приватного участка ядро считает
   * для названного пайщика, как в реестре участков стола.
   *
   * @throws DomainError `BRANCH_CARD_PACKAGE_NOT_ALLOWED` — пакет вне перечня.
   */
  async list(packageId: string, coopname: string, username?: string): Promise<InnerAppBranchCard[]> {
    if (!BRANCH_CARD_PACKAGES.has(packageId)) {
      throw DomainError.forbidden('BRANCH_CARD_PACKAGE_NOT_ALLOWED', { package_id: packageId });
    }
    const member = typeof username === 'string' && /^[a-z1-5.]{1,12}$/.test(username) ? username : undefined;
    // Пустой braname — все участки кооператива: интерактор отбирает участок только по непустому имени.
    const branches = await this.branchInteractor.getBranches({ coopname, braname: '' }, member);
    return branches.map((branch) => publicCard(new BranchDTO(branch)));
  }
}

/** Открытая часть карточки; копия через JSON отбрасывает классы DTO. */
function publicCard(dto: BranchDTO): InnerAppBranchCard {
  const source = dto as unknown as Record<string, unknown>;
  const card: Record<string, unknown> = {};
  for (const field of PUBLIC_BRANCH_FIELDS) card[field] = source[field] ?? null;
  return JSON.parse(JSON.stringify(card)) as InnerAppBranchCard;
}
