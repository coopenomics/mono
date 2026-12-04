import { Field, Float, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { InnerAppSubscriptionStatus } from '@coopenomics/innercoop';

/**
 * Подписка кооператива на приложение каталога — как её видит узел: состояние
 * у провайдера, пробный срок и ближайшее списание. Перечисление состояния
 * зарегистрировано ядром под именем `ProviderAppSubscriptionStatus`.
 */
@ObjectType('AppsCatalogSubscription', { description: 'Подписка кооператива на приложение каталога' })
export class AppsCatalogSubscriptionDTO {
  @Field(() => InnerAppSubscriptionStatus, { description: 'Состояние подписки у провайдера' })
  status!: InnerAppSubscriptionStatus;

  @Field(() => Boolean, { description: 'Идёт пробный срок: до его конца оплата не списывается' })
  isTrial!: boolean;

  @Field(() => String, { nullable: true, description: 'Конец пробного срока; пусто — подписка платная' })
  trialEndsAt!: string | null;

  @Field(() => String, { description: 'Начало подписки' })
  startedAt!: string;

  @Field(() => String, { description: 'Оплачено по' })
  expiresAt!: string;

  @Field(() => String, { nullable: true, description: 'Ближайшее списание с кошелька членских взносов у оператора' })
  nextPaymentDue!: string | null;

  @Field(() => Float, { description: 'Цена за период, ₽ — зафиксирована при оформлении' })
  amountPerPeriod!: number;
}

/**
 * Шаг установки версии на узле (04.12.2026): оркестратор устанавливает новую версию
 * сам, председатель видит шаг на странице приложения.
 */
export enum CatalogAppInstallPhase {
  /** Узел сверяет версию с каталогом по просьбе председателя. */
  CHECK = 'check',
  /** Загрузка приложения из каталога. */
  PULL = 'pull',
  /** Запуск новой версии. */
  START = 'start',
  /** Проверка, что новая версия отвечает. */
  HEALTH = 'health',
  /** Подключение стола новой версии. */
  FRONTEND = 'frontend',
}

registerEnumType(CatalogAppInstallPhase, {
  name: 'CatalogAppInstallPhase',
  description: 'Шаг установки версии приложения на узле',
});

/** Причина неудачной установки версии — для текста председателю. */
export enum CatalogAppInstallFailureReason {
  /** Каталог не выдал доступ к пакету. */
  ACCESS = 'access',
  /** Приложение не загрузилось из каталога. */
  DOWNLOAD = 'download',
  /** Новая версия не запустилась. */
  START = 'start',
  /** Узел не выдал приложению его базу. */
  DATABASE = 'database',
  /** Узел не выдал приложению доступ к шине событий. */
  EVENTS = 'events',
  /** Новая версия не ответила на проверку. */
  HEALTHCHECK = 'healthcheck',
  /** Узел не записал новую версию в реестр приложений. */
  REGISTRY = 'registry',
  /** Причина не названа оркестратором. */
  UNKNOWN = 'unknown',
}

registerEnumType(CatalogAppInstallFailureReason, {
  name: 'CatalogAppInstallFailureReason',
  description: 'Причина неудачной установки версии приложения',
});

@ObjectType('CatalogAppInstallProgress', { description: 'Установка версии приложения, которая идёт на узле сейчас' })
export class CatalogAppInstallProgressDTO {
  @Field(() => String, { nullable: true, description: 'Устанавливаемая версия; пусто — узел ещё сверяет версию с каталогом' })
  version!: string | null;

  @Field(() => CatalogAppInstallPhase, { description: 'Текущий шаг установки' })
  phase!: CatalogAppInstallPhase;

  @Field(() => String, { description: 'Начало установки' })
  startedAt!: string;
}

@ObjectType('CatalogAppInstallFailure', { description: 'Последняя неудачная попытка установить версию приложения' })
export class CatalogAppInstallFailureDTO {
  @Field(() => String, { description: 'Версия, которую не удалось установить' })
  version!: string;

  @Field(() => CatalogAppInstallFailureReason, { description: 'Причина неудачи' })
  reason!: CatalogAppInstallFailureReason;

  @Field(() => String, { description: 'Время неудачи' })
  at!: string;
}

/**
 * Приложение каталога на витрине узла: что это, сколько стоит, подключено ли,
 * установлен ли его фронт и включено ли оно на рабочем столе. Источники —
 * каталог (список пакетов), провайдер (цена, пробный срок, подписка),
 * оркестратор (фронт в кэше) и таблица узла (переключатель).
 */
@ObjectType()
export class AppsCatalogRemotePackageDTO {
  @Field({ description: 'Идентификатор пакета (например, @voskhod/demoapp)' })
  packageId!: string;

  @Field({ description: 'Имя владельца пакета (кооператив-разработчик)' })
  publisher!: string;

  @Field(() => [String], {
    description: 'Совместимые subnet (chain_id блокчейна ЦК)',
  })
  compatibleSubnets!: string[];

  @Field(() => String, {
    nullable: true,
    description: 'Последняя активная версия (semver). null = релизов ещё нет.',
  })
  lastActiveVersion?: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Версия, установленная на узле кооператива; пусто — приложение не установлено',
  })
  installedVersion?: string | null;

  @Field(() => Boolean, {
    description: 'Оркестратор приложений узла ответил; нет — состояние установки неизвестно',
  })
  appsOrchestratorOnline!: boolean;

  @Field({ description: 'Название приложения' })
  title!: string;

  @Field({ description: 'Краткое описание' })
  description!: string;

  @Field(() => Float, { description: 'Стоимость подписки у провайдера подключения, ₽ в месяц' })
  rubPerMonth!: number;

  @Field(() => Int, { description: 'Пробный срок из публикации пакета, дней; 0 — оплата с первого дня' })
  trialDays!: number;

  @Field(() => AppsCatalogSubscriptionDTO, {
    nullable: true,
    description: 'Действующая подписка кооператива; пусто — приложение не подключено',
  })
  subscription!: AppsCatalogSubscriptionDTO | null;

  @Field(() => Boolean, { description: 'Приложение установлено на узле: его фронт или бэкенд получен оркестратором' })
  installed!: boolean;

  @Field(() => Boolean, {
    description:
      'У установленного приложения есть свой рабочий стол. Приложение без стола (только бэкенд и настройки ' +
      'в каталоге) установлено, когда получен бэкенд: шага «стол добавлен в меню» у него нет',
  })
  hasDesk!: boolean;

  @Field(() => Boolean, { description: 'Приложение включено на рабочем столе узла' })
  enabled!: boolean;

  @Field(() => Boolean, { description: 'Новая версия просит права ядра сверх согласия и ждёт ответа председателя' })
  rightsPending!: boolean;

  @Field(() => String, {
    nullable: true,
    description:
      'Причина, по которой шлюз узла не подключил установленное приложение к общей схеме: приложение недоступно, ' +
      'нарушает правило имён схемы или конфликтует с ядром или с установленным раньше приложением. ' +
      'Пусто — приложение в схеме',
  })
  schemaExcludedReason!: string | null;

  @Field(() => CatalogAppInstallProgressDTO, {
    nullable: true,
    description: 'Установка версии, которая идёт на узле сейчас; пусто — узел ничего не устанавливает',
  })
  installProgress!: CatalogAppInstallProgressDTO | null;

  @Field(() => CatalogAppInstallFailureDTO, {
    nullable: true,
    description: 'Последняя неудачная попытка установить версию; узел повторяет её сам. Пусто — неудач нет',
  })
  installFailure!: CatalogAppInstallFailureDTO | null;
}
