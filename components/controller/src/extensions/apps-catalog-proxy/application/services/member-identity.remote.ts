import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import {
  ACCOUNT_PORT,
  INDIVIDUAL_PORT,
  InnerAccountType,
  ORGANIZATION_PORT,
  type IAccountPort,
  type IIndividualPort,
  type IOrganizationPort,
} from '@coopenomics/innercoop';

/** Имя порта ядра в манифесте приложения. */
export const MEMBER_IDENTITY_PORT = 'identity';
export const MEMBER_IDENTITY_METHODS = ['get'] as const;

/**
 * Пакеты, которым ядро отдаёт анкету пайщика целиком. Согласие председателя
 * даёт право вызвать порт, перечень ограничивает круг пакетов: паспорт и
 * адрес пайщика ядро не передаёт приложению, которое просто заявило порт.
 */
const READERS: readonly string[] = ['@voskhod/cardcoop'];

const USERNAME = /^[a-z1-5.]{1,12}$/;

/** Анкета пайщика: вид субъекта и карточка, которую ведёт кооператив. */
export interface MemberIdentity {
  kind: InnerAccountType;
  /** Карточка субъекта; `null` — учётная запись есть, карточки нет. */
  card: Record<string, unknown> | null;
}

/**
 * Анкета пайщика для приложения «Карта кооператора» (03.12.2026, 487-41).
 *
 * Карта подтверждает членство: в подтверждение идут ФИО и отпечатки остальных
 * полей, а по гранту сети анкета целиком передаётся другому кооперативу.
 * Прежде расширение читало анкету портами карточек физлица и организации в
 * процессе ядра; приложению ядро отдаёт её этим портом. Для ИП отдельного
 * порта карточки нет — блок берётся из учётной записи, как в расширении.
 *
 * Пайщик без анкеты — `null`; учётная запись без карточки субъекта —
 * `card: null`. Приложение различает эти случаи, как различало расширение.
 */
@Injectable()
export class MemberIdentityRemote {
  constructor(
    @Inject(ACCOUNT_PORT) private readonly accounts: IAccountPort,
    @Inject(INDIVIDUAL_PORT) private readonly individuals: IIndividualPort,
    @Inject(ORGANIZATION_PORT) private readonly organizations: IOrganizationPort,
  ) {}

  /**
   * @throws DomainError `APPS_CATALOG_PROXY_IDENTITY_NOT_READER` — пакет вне перечня;
   *   `APPS_CATALOG_PROXY_IDENTITY_INVALID` — имя пайщика составлено неверно.
   */
  async call(packageId: string, _method: string, args: unknown[]): Promise<MemberIdentity | null> {
    if (!READERS.includes(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_IDENTITY_NOT_READER', { package_id: packageId });
    }
    const username = args[0];
    if (typeof username !== 'string' || !USERNAME.test(username)) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_IDENTITY_INVALID', { package_id: packageId });
    }
    const account = await this.accounts.getAccount(username);
    const privateAccount = account.private_account;
    if (!privateAccount) return null;
    const kind = privateAccount.type;
    return { kind, card: await this.readCard(kind, username, privateAccount) };
  }

  private async readCard(
    kind: InnerAccountType,
    username: string,
    privateAccount: { entrepreneur_data?: Record<string, unknown> },
  ): Promise<Record<string, unknown> | null> {
    if (kind === InnerAccountType.individual) {
      return (await this.individuals.findByUsername(username)) as unknown as Record<string, unknown>;
    }
    if (kind === InnerAccountType.organization) {
      return (await this.organizations.findByUsername(username)) as unknown as Record<string, unknown>;
    }
    return privateAccount.entrepreneur_data ?? null;
  }
}
