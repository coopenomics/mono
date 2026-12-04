import { Args, Resolver, Subscription } from '@nestjs/graphql';
import { Inject } from '@nestjs/common';
import type { PubSub } from 'graphql-subscriptions';
import { CurrentUser, DomainError } from '@coopenomics/extension-kit';
import { PUB_SUB } from '~/infrastructure/pubsub/pubsub.module';
import {
  ChainChangesService,
  chainChangesAppsOwnerTopic,
  chainChangesAppsStaffTopic,
  chainChangesAppsTopic,
  chainChangesOwnerTopic,
  chainChangesStaffTopic,
  chainChangesTopic,
} from '~/infrastructure/blockchain/chain-changes.service';
import config from '~/config/config';
import { isCouncilRole } from '~/shared/utils/council-roles';
import { ChainChangeDTO, ChainChangesInputDTO } from '../dto/chain-change.dto';


/** Код ленты приложения каталога — пакет `@scope/name`. */
const APP_PACKAGE_CODE = /^@[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9-]{0,63}$/;
/** Таблица приложения: имя таблицы базы. */
const APP_TABLE = /^[a-z][a-z0-9_]{0,62}$/;


function isAppTable(ref: { code: string; table: string }): boolean {
  return APP_PACKAGE_CODE.test(ref.code) && APP_TABLE.test(ref.table);
}

/** Каналы таблицы приложения, положенные пайщику: общий, свой и — персоналу — служебный. */
function appTableTopics(ref: { code: string; table: string }, username: string, staff: boolean): string[] {
  const topics = [
    chainChangesTopic(config.coopname, ref.code, ref.table),
    chainChangesOwnerTopic(config.coopname, ref.code, ref.table, username),
  ];
  if (staff) topics.push(chainChangesStaffTopic(config.coopname, ref.code, ref.table));
  return topics;
}

/**
 * Общие каналы приложений каталога, положенные пайщику: открытые сигналы,
 * сигналы его строк и — совету — служебные. Персонал таблиц приложения ядро
 * знает только в лице совета: назначений персонала у приложений нет.
 */
function allAppsTopics(username: string, role: string | undefined): string[] {
  const topics = [chainChangesAppsTopic(config.coopname), chainChangesAppsOwnerTopic(config.coopname, username)];
  if (isCouncilRole(role)) topics.push(chainChangesAppsStaffTopic(config.coopname));
  return topics;
}

@Resolver()
export class ChainChangesResolver {
  constructor(
    private readonly feed: ChainChangesService,
    @Inject(PUB_SUB) private readonly pubSub: PubSub
  ) {}

  /**
   * Лента изменений цепи: сигнал «данные изменились, перечитай» для столов.
   * Каналы выбирает сервер по праву пайщика: таблица, открытая всем, — общий
   * канал; личная — строки самого пайщика, а персоналу (совет и назначенные
   * расширением) все строки; служебная — только персоналу. Необъявленную
   * таблицу слушать нельзя.
   */
  @Subscription(() => ChainChangeDTO, {
    name: 'chainChanges',
    description: 'Изменения данных кооператива в цепи: сигнал к дочитке. Ядро отправляет его, когда изменение уже в базе узла.',
    resolve: (payload: { chainChanges: ChainChangeDTO }) => payload.chainChanges,
  })
  chainChanges(
    @CurrentUser() user: { username?: string; role?: string },
    @Args('input') input: ChainChangesInputDTO
  ): AsyncIterator<{ chainChanges: ChainChangeDTO }> {
    if (input.coopname !== config.coopname) {
      throw DomainError.forbidden('BLOCKCHAIN_CHANGES_FOREIGN_COOPERATIVE');
    }
    const username = user?.username;
    if (!username) {
      throw DomainError.forbidden('BLOCKCHAIN_CHANGES_MEMBER_ONLY');
    }
    const listed = input.tables?.length ? input.tables : null;
    const requested = listed ?? this.feed.declared();

    const topics = new Set<string>();
    for (const ref of requested) {
      for (const topic of this.topicsOf(ref, user, username)) topics.add(topic);
    }
    // Без перечня — все таблицы ленты, в том числе таблицы приложений
    // каталога: ядро их не объявляет, поэтому их сигналы идут общим каналом.
    if (!listed) for (const topic of allAppsTopics(username, user.role)) topics.add(topic);
    return this.pubSub.asyncIterator([...topics]);
  }

  /**
   * Каналы таблицы, положенные пайщику. Таблица приложения каталога (код —
   * пакет `@scope/name`, 487-39) ядром не объявляется, видимость сигнала
   * задаёт приложение при публикации: пайщик слушает общий канал, свой и —
   * персоналу — служебный, сигнал другой видимости до него не дойдёт.
   */
  private topicsOf(ref: { code: string; table: string }, user: { username?: string; role?: string }, username: string): string[] {
    const declared = this.feed.tableOf(ref.code, ref.table);
    const staff = this.feed.isStaff(ref.code, user);
    if (!declared && isAppTable(ref)) return appTableTopics(ref, username, staff);
    if (!declared) {
      throw DomainError.forbidden('BLOCKCHAIN_CHANGES_TABLE_NOT_IN_FEED', { contract: ref.code, table: ref.table });
    }
    if (declared.staff_only) {
      // Служебная таблица: пайщик вне персонала её сигналов не получает.
      return staff ? [chainChangesStaffTopic(config.coopname, ref.code, ref.table)] : [];
    }
    if (declared.owner_field) {
      return [
        staff
          ? chainChangesStaffTopic(config.coopname, ref.code, ref.table)
          : chainChangesOwnerTopic(config.coopname, ref.code, ref.table, username),
      ];
    }
    return [chainChangesTopic(config.coopname, ref.code, ref.table)];
  }
}
