import { Field, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { createPaginationResult } from '@coopenomics/extension-kit';
import {
  IntercoopHoldStatus,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
  IntercoopReconciliationStatus,
} from '~/domain/intercoop/enums/intercoop.enums';
import { IntercoopClearingLimitMode } from '../services/clearing-reconciliation.service';

// ── Перечисления GraphQL ────────────────────────────────────────────────────

registerEnumType(IntercoopLinkStatus, {
  name: 'IntercoopLinkStatus',
  description: 'Состояние федеративной связи между кооперативами',
});

registerEnumType(IntercoopManifestMode, {
  name: 'IntercoopManifestMode',
  description: 'Режим проверки совместимости смарт-контрактов партнёра',
});

registerEnumType(IntercoopHoldStatus, {
  name: 'IntercoopHoldStatus',
  description: 'Состояние двухфазного каскадного резерва операции',
});

registerEnumType(IntercoopReconciliationStatus, {
  name: 'IntercoopReconciliationStatus',
  description: 'Состояние расчётного периода и Акта сверки по ребру',
});

registerEnumType(IntercoopObligationDirection, {
  name: 'IntercoopObligationDirection',
  description: 'Направление встречного обязательства или банковского погашения',
});

registerEnumType(IntercoopClearingLimitMode, {
  name: 'IntercoopClearingLimitMode',
  description: 'Режим расчётов по ребру: предоплата или клиринговый лимит',
});

// ── Выходные типы (ObjectType) ──────────────────────────────────────────────

@ObjectType('FederationOrgMeta', {
  description: 'Реквизиты организации кооператива-партнёра',
})
export class FederationOrgMetaDTO {
  @Field(() => String, { nullable: true, description: 'Полное наименование кооператива' })
  fullName?: string | null;

  @Field(() => String, { nullable: true, description: 'Краткое наименование кооператива' })
  shortName?: string | null;

  @Field(() => String, { nullable: true, description: 'ИНН организации' })
  inn?: string | null;

  @Field(() => String, { nullable: true, description: 'ОГРН организации' })
  ogrn?: string | null;

  @Field(() => String, { nullable: true, description: 'Юрисдикция кооператива' })
  jurisdiction?: string | null;
}

@ObjectType('FederationAppDescriptor', {
  description: 'Подключённое на узле федеративное приложение и поддерживаемые версии обмена',
})
export class FederationAppDescriptorDTO {
  @Field(() => String, { description: 'Код прикладного приложения' })
  app!: string;

  @Field(() => [String], { description: 'Поддерживаемые версии формата обмена данными' })
  dtoVersions!: string[];
}

@ObjectType('FederationDiscoveryResult', {
  description: 'Сведения об узле партнёра, полученные по его домену с результатом первичной аттестации',
})
export class FederationDiscoveryResultDTO {
  @Field(() => String, { description: 'Идентификатор блокчейн-подсети партнёра' })
  chainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива-партнёра в цепи' })
  account!: string;

  @Field(() => String, { description: 'Адрес публичной ноды чтения блокчейн-подсети партнёра' })
  publicRpcUrl!: string;

  @Field(() => String, { description: 'Публичный адрес межкооперативного шлюза партнёра' })
  endpointUrl!: string;

  @Field(() => Int, { description: 'Минимальная поддерживаемая версия протокола обмена' })
  protocolMin!: number;

  @Field(() => Int, { description: 'Максимальная поддерживаемая версия протокола обмена' })
  protocolMax!: number;

  @Field(() => IntercoopManifestMode, { description: 'Режим проверки совместимости контрактов' })
  manifestMode!: IntercoopManifestMode;

  @Field(() => String, { description: 'Контрольный хэш активного манифеста совместимости' })
  manifestHash!: string;

  @Field(() => [FederationAppDescriptorDTO], { description: 'Установленные федеративные приложения узла' })
  apps!: FederationAppDescriptorDTO[];

  @Field(() => FederationOrgMetaDTO, { nullable: true, description: 'Реквизиты организации партнёра' })
  organization?: FederationOrgMetaDTO | null;

  @Field(() => Boolean, { description: 'Пройдена ли криптографическая аттестация системных контрактов' })
  level1Attested!: boolean;

  @Field(() => String, { nullable: true, description: 'Код причины отказа аттестации при наличии' })
  attestationReasonCode?: string | null;

  @Field(() => Boolean, { description: 'Оформлено ли взаимное членство между кооперативами' })
  mutualMembership!: boolean;

  @Field(() => Boolean, { description: 'Является ли партнёр пайщиком-организацией нашего кооператива' })
  peerIsMemberLocally!: boolean;

  @Field(() => Boolean, { description: 'Является ли наш кооператив пайщиком-организацией у партнёра' })
  localIsMemberAtPeer!: boolean;

  @Field(() => Boolean, { description: 'Работают ли оба кооператива в одной подсети' })
  sameChain!: boolean;
}

@ObjectType('FederationLink', {
  description: 'Федеративная связь (ребро) с кооперативом-партнёром',
})
export class FederationLinkDTO {
  @Field(() => String, { description: 'Уникальный ключ ребра между двумя кооперативами' })
  edgeKey!: string;

  @Field(() => String, { nullable: true, description: 'Идентификатор записи связи в реестре цепи' })
  linkId?: string | null;

  @Field(() => String, { description: 'Учётное имя нашего кооператива' })
  coopname!: string;

  @Field(() => String, { description: 'Идентификатор блокчейн-подсети партнёра' })
  peerChainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива-партнёра' })
  peerAccount!: string;

  @Field(() => IntercoopLinkStatus, { description: 'Текущее состояние федеративной связи' })
  status!: IntercoopLinkStatus;

  @Field(() => IntercoopManifestMode, { description: 'Режим проверки совместимости контрактов' })
  manifestMode!: IntercoopManifestMode;

  @Field(() => String, { description: 'Контрольный хэш манифеста совместимости' })
  manifestHash!: string;

  @Field(() => Int, { description: 'Минимальная согласованная версия протокола' })
  protocolMin!: number;

  @Field(() => Int, { description: 'Максимальная согласованная версия протокола' })
  protocolMax!: number;

  @Field(() => String, { description: 'Сумма исходящих обязательств по ребру' })
  outboundBalance!: string;

  @Field(() => String, { description: 'Сумма входящих обязательств по ребру' })
  inboundBalance!: string;

  @Field(() => String, { description: 'Согласованный лимит открытого сальдо по ребру' })
  openBalanceLimit!: string;

  @Field(() => String, { description: 'Накопленный вес клиринга по состоянию последнего пересчёта' })
  decayedClearingVol!: string;

  @Field(() => String, { description: 'Актуальный вес клиринга с учётом временного затухания' })
  currentClearingWeight!: string;

  @Field(() => String, { nullable: true, description: 'Время последнего пересчёта веса клиринга' })
  decayUpdatedAt?: string | null;

  @Field(() => String, { description: 'Бегущий контрольный хэш книги обязательств по ребру' })
  ledgerChainHash!: string;

  @Field(() => String, { description: 'Порядковый номер последней записи обязательства' })
  ledgerSeq!: string;

  @Field(() => String, { nullable: true, description: 'Хэш последнего подписанного Акта сверки' })
  lastReconcileHash?: string | null;

  @Field(() => String, { nullable: true, description: 'Время последнего закрытия периода' })
  lastReconcileAt?: string | null;

  @Field(() => [String], { description: 'Перечень подключённых на ребре прикладных приложений' })
  enabledApps!: string[];

  @Field(() => String, { nullable: true, description: 'Адрес межкооперативного шлюза партнёра' })
  endpointUrl?: string | null;

  @Field(() => String, { nullable: true, description: 'Адрес ноды чтения подсети партнёра' })
  peerRpcUrl?: string | null;

  @Field(() => String, { nullable: true, description: 'Код причины деградации связи при наличии' })
  degradedReason?: string | null;

  @Field(() => FederationOrgMetaDTO, { nullable: true, description: 'Реквизиты организации партнёра' })
  peerOrgMeta?: FederationOrgMetaDTO | null;

  @Field(() => Date, { nullable: true, description: 'Время последней успешной аттестации' })
  lastAttestedAt?: Date | null;

  @Field(() => Date, { nullable: true, description: 'Момент начала недоступности узла партнёра' })
  unreachableSince?: Date | null;

  @Field(() => Int, { nullable: true, description: 'Задержка синхронизации репликации в секундах' })
  lagSeconds?: number | null;

  @Field(() => Int, { description: 'Количество активных временных резервов по ребру' })
  activeHoldsCount!: number;

  @Field(() => Boolean, { description: 'Наличие неразрешённого расхождения контрольного хэша книги' })
  hasLedgerMismatch!: boolean;
}

export const PaginatedFederationLinksDTO = createPaginationResult(
  FederationLinkDTO,
  'PaginatedFederationLinks',
);

@ObjectType('FederationGraphNeighbor', {
  description: 'Смежный кооператив в объявлении топологии узла',
})
export class FederationGraphNeighborDTO {
  @Field(() => String, { description: 'Идентификатор блокчейн-подсети соседа' })
  peerChainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива-соседа' })
  peerAccount!: string;

  @Field(() => IntercoopLinkStatus, { description: 'Состояние ребра с соседом' })
  status!: IntercoopLinkStatus;

  @Field(() => [String], { description: 'Подключённые приложения на этом ребре' })
  apps!: string[];
}

@ObjectType('FederationGraphNode', {
  description: 'Кооператив-участник на карте связного графа федерации',
})
export class FederationGraphNodeDTO {
  @Field(() => String, { description: 'Уникальный идентификатор узла в формате подсеть:аккаунт' })
  nodeId!: string;

  @Field(() => String, { description: 'Идентификатор блокчейн-подсети кооператива' })
  chainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива' })
  account!: string;

  @Field(() => Boolean, { description: 'Признак текущего кооператива узла' })
  isLocal!: boolean;

  @Field(() => String, { nullable: true, description: 'Отображаемое название кооператива' })
  shortName?: string | null;

  @Field(() => String, { description: 'Порядковый номер объявления состояния узла' })
  seq!: string;

  @Field(() => Date, { nullable: true, description: 'Время публикации объявления топологии' })
  announcedAt?: Date | null;

  @Field(() => [FederationGraphNeighborDTO], { description: 'Прямые соседи узла в графе' })
  neighbors!: FederationGraphNeighborDTO[];
}

@ObjectType('FederationGraphEdge', {
  description: 'Связь между двумя кооперативами на карте графа федерации',
})
export class FederationGraphEdgeDTO {
  @Field(() => String, { description: 'Уникальный идентификатор ребра на карте графа' })
  id!: string;

  @Field(() => String, { description: 'Идентификатор исходного узла' })
  sourceNodeId!: string;

  @Field(() => String, { description: 'Идентификатор целевого узла' })
  targetNodeId!: string;

  @Field(() => String, { nullable: true, description: 'Ключ прямого ребра нашего узла' })
  edgeKey?: string | null;

  @Field(() => IntercoopLinkStatus, { description: 'Состояние ребра' })
  status!: IntercoopLinkStatus;

  @Field(() => [String], { description: 'Аттестованные приложения на ребре' })
  enabledApps!: string[];

  @Field(() => Int, { nullable: true, description: 'Задержка синхронизации по прямому ребру в секундах' })
  lagSeconds?: number | null;

  @Field(() => String, { nullable: true, description: 'Согласованный диапазон версий протокола' })
  protocolRange?: string | null;

  @Field(() => String, { nullable: true, description: 'Лимит открытого сальдо по ребру' })
  openBalanceLimit?: string | null;

  @Field(() => String, { nullable: true, description: 'Исходящие обязательства по ребру' })
  outboundBalance?: string | null;

  @Field(() => String, { nullable: true, description: 'Входящие обязательства по ребру' })
  inboundBalance?: string | null;

  @Field(() => String, { nullable: true, description: 'Актуальный вес клиринга по ребру' })
  clearingWeight?: string | null;

  @Field(() => Boolean, { description: 'Признак прямого ребра текущего кооператива' })
  isDirect!: boolean;

  @Field(() => String, { nullable: true, description: 'Код причины деградации при наличии' })
  degradedReason?: string | null;
}

@ObjectType('FederationGraph', {
  description: 'Сводка и топология графа федерации для интерактивной карты',
})
export class FederationGraphDTO {
  @Field(() => String, { description: 'Идентификатор текущего узла кооператива' })
  localNodeId!: string;

  @Field(() => String, { description: 'Идентификатор блокчейн-подсети текущего кооператива' })
  localChainId!: string;

  @Field(() => String, { description: 'Учётное имя текущего кооператива' })
  localAccount!: string;

  @Field(() => Int, { description: 'Общее число узлов в связном графе федерации' })
  totalNodes!: number;

  @Field(() => Int, { description: 'Число активных прямых связей' })
  activeLinksCount!: number;

  @Field(() => Int, { description: 'Число связей в состоянии деградации' })
  degradedLinksCount!: number;

  @Field(() => Int, { description: 'Число связей на паузе' })
  pausedLinksCount!: number;

  @Field(() => Int, { description: 'Число остановленных связей в процессе выхода' })
  suspendedLinksCount!: number;

  @Field(() => Int, { description: 'Количество активных двухфазных резервов' })
  totalActiveHolds!: number;

  @Field(() => [FederationGraphNodeDTO], { description: 'Узлы графа федерации' })
  nodes!: FederationGraphNodeDTO[];

  @Field(() => [FederationGraphEdgeDTO], { description: 'Рёбра графа федерации' })
  edges!: FederationGraphEdgeDTO[];
}

@ObjectType('FederationGovernanceSummary', {
  description: 'Сводка открытых операций и сальдо перед управленческим решением Совета',
})
export class FederationGovernanceSummaryDTO {
  @Field(() => String, { description: 'Уникальный ключ ребра' })
  edgeKey!: string;

  @Field(() => IntercoopLinkStatus, { description: 'Текущее состояние связи' })
  status!: IntercoopLinkStatus;

  @Field(() => Int, { description: 'Количество активных незавершённых резервов по ребру' })
  activeHoldsCount!: number;

  @Field(() => String, { description: 'Сумма исходящих обязательств' })
  outboundBalance!: string;

  @Field(() => String, { description: 'Сумма входящих обязательств' })
  inboundBalance!: string;

  @Field(() => String, { description: 'Нетто-сальдо к перечислению или получению' })
  netBalance!: string;

  @Field(() => String, { description: 'Код учётной валюты ребра' })
  unit!: string;

  @Field(() => Boolean, { description: 'Есть ли неразрешённое расхождение контрольного хэша книги' })
  hasUnresolvedMismatch!: boolean;

  @Field(() => Boolean, { description: 'Выполнены ли условия для окончательного закрытия ребра' })
  canCloseLink!: boolean;
}

@ObjectType('FederationLedgerEntry', {
  description: 'Построчная запись обязательства в книге расчётов по ребру',
})
export class FederationLedgerEntryDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Порядковый номер записи в книге ребра' })
  seq!: string;

  @Field(() => IntercoopObligationDirection, { description: 'Направление обязательства' })
  direction!: IntercoopObligationDirection;

  @Field(() => String, { description: 'Прикладное приложение, породившее операцию' })
  app!: string;

  @Field(() => String, { description: 'Сумма обязательства' })
  amount!: string;

  @Field(() => String, { description: 'Код учётной валюты' })
  unit!: string;

  @Field(() => String, { description: 'Идентификатор исходной операции' })
  opRef!: string;

  @Field(() => String, { description: 'Хэш подписанного первичного документа (АПП)' })
  docHash!: string;

  @Field(() => String, { description: 'Бегущий контрольный хэш книги после данной записи' })
  ledgerChainHash!: string;

  @Field(() => String, { nullable: true, description: 'Идентификатор закрытого расчётного периода' })
  reconcilePeriodId?: string | null;

  @Field(() => Int, { nullable: true, description: 'Номер блока подтверждения в цепи' })
  blockNum?: number | null;

  @Field(() => String, { nullable: true, description: 'Идентификатор транзакции в цепи' })
  trxId?: string | null;

  @Field(() => Date, { description: 'Дата и время отражения операции' })
  createdAt!: Date;
}

export const PaginatedFederationLedgerEntriesDTO = createPaginationResult(
  FederationLedgerEntryDTO,
  'PaginatedFederationLedgerEntries',
);

@ObjectType('FederationReconciliation', {
  description: 'Расчётный период, двусторонний Акт сверки и отметка банковского погашения',
})
export class FederationReconciliationDTO {
  @Field(() => String, { description: 'Идентификатор записи сверки' })
  id!: string;

  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Наименование расчётного периода' })
  periodId!: string;

  @Field(() => IntercoopReconciliationStatus, { description: 'Состояние сверки периода' })
  status!: IntercoopReconciliationStatus;

  @Field(() => String, { description: 'Начальный порядковый номер операций периода' })
  fromSeq!: string;

  @Field(() => String, { description: 'Конечный порядковый номер операций периода' })
  toSeq!: string;

  @Field(() => String, { description: 'Контрольный бегущий хэш книги на конец периода' })
  expectedLedgerHash!: string;

  @Field(() => String, { nullable: true, description: 'Хэш подписанного двустороннего Акта сверки' })
  reconcileActHash?: string | null;

  @Field(() => String, { description: 'Итого исходящих обязательств за период' })
  outboundTotal!: string;

  @Field(() => String, { description: 'Итого входящих обязательств за период' })
  inboundTotal!: string;

  @Field(() => String, { description: 'Нетто-сальдо к перечислению после взаимозачёта' })
  netAmount!: string;

  @Field(() => String, { description: 'Код учётной валюты' })
  unit!: string;

  @Field(() => String, { nullable: true, description: 'Реквизиты банковского платёжного поручения' })
  settlementReference?: string | null;

  @Field(() => Date, { nullable: true, description: 'Дата подтверждения банковского погашения' })
  settledAt?: Date | null;

  @Field(() => Date, { description: 'Дата создания записи сверки' })
  createdAt!: Date;

  @Field(() => Date, { description: 'Дата последнего обновления записи сверки' })
  updatedAt!: Date;
}

export const PaginatedFederationReconciliationsDTO = createPaginationResult(
  FederationReconciliationDTO,
  'PaginatedFederationReconciliations',
);

@ObjectType('FederationClearingSummary', {
  description: 'Агрегированные он-чейн показатели клиринга и сверки по выбранному ребру',
})
export class FederationClearingSummaryDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Идентификатор блокчейн-подсети партнёра' })
  peerChainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива-партнёра' })
  peerAccount!: string;

  @Field(() => String, { description: 'Код учётной валюты ребра' })
  unit!: string;

  @Field(() => IntercoopClearingLimitMode, { description: 'Режим расчётов: предоплата или клиринг' })
  limitMode!: IntercoopClearingLimitMode;

  @Field(() => String, { description: 'Текущий он-чейн остаток исходящих обязательств' })
  outboundBalance!: string;

  @Field(() => String, { description: 'Текущий он-чейн остаток входящих обязательств' })
  inboundBalance!: string;

  @Field(() => String, { description: 'Установленный лимит открытого сальдо' })
  openBalanceLimit!: string;

  @Field(() => String, { description: 'Доступный лимит для новых исходящих операций' })
  availableOutboundLimit!: string;

  @Field(() => String, { description: 'Актуальный экспоненциально затухающий вес клиринга' })
  clearingWeight!: string;

  @Field(() => String, { description: 'Порядковый номер последней записи обязательств' })
  ledgerSeq!: string;

  @Field(() => String, { description: 'Текущий бегущий контрольный хэш книги обязательств' })
  ledgerChainHash!: string;

  @Field(() => Boolean, { description: 'Есть ли расхождение контрольного хэша, блокирующее закрытие периода' })
  hasUnresolvedMismatch!: boolean;

  @Field(() => String, { description: 'Сумма встречных обязательств к автоматическому зачёту за открытый период' })
  offsetAmount!: string;

  @Field(() => String, { description: 'Нетто-сальдо к перечислению за открытый период' })
  netAmount!: string;

  @Field(() => IntercoopObligationDirection, {
    nullable: true,
    description: 'Направление нетто-сальдо открытого периода',
  })
  netDirection?: IntercoopObligationDirection | null;

  @Field(() => Int, { description: 'Количество активных резервов по ребру' })
  activeHoldsCount!: number;
}

@ObjectType('FederationActionResult', {
  description: 'Результат выполнения управленческого действия по федеративной связи',
})
export class FederationActionResultDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => IntercoopLinkStatus, { description: 'Состояние связи после выполнения действия' })
  status!: IntercoopLinkStatus;

  @Field(() => String, { nullable: true, description: 'Идентификатор транзакции в блокчейне' })
  transactionId?: string | null;

  @Field(() => String, { nullable: true, description: 'Пояснение к результату действия' })
  message?: string | null;
}

@ObjectType('FederationReconcileActionResult', {
  description: 'Результат формирования или фиксации Акта сверки за расчётный период',
})
export class FederationReconcileActionResultDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Наименование расчётного периода' })
  periodId!: string;

  @Field(() => IntercoopReconciliationStatus, { description: 'Состояние периода после операции' })
  status!: IntercoopReconciliationStatus;

  @Field(() => String, { nullable: true, description: 'Хэш подписанного Акта сверки' })
  reconcileActHash?: string | null;

  @Field(() => Boolean, { description: 'Подтверждён ли обмен Актом сверки с узлом партнёра' })
  peerAccepted!: boolean;
}

// ── Входные типы (InputType) ────────────────────────────────────────────────

@InputType('FederationDiscoverPeerInput', {
  description: 'Параметры поиска кооператива-партнёра по домену узла',
})
export class FederationDiscoverPeerInputDTO {
  @Field(() => String, { description: 'Домен или публичный адрес узла кооператива-партнёра' })
  domainOrUrl!: string;

  @Field(() => IntercoopManifestMode, {
    nullable: true,
    description: 'Режим проверки манифеста совместимости (по умолчанию — подписанный манифест АНО)',
  })
  manifestMode?: IntercoopManifestMode | null;

  @Field(() => String, {
    nullable: true,
    description: 'Контрольный хэш собственного манифеста при парном закреплении',
  })
  customManifestHash?: string | null;
}

@InputType('FederationLinksFilterInput', {
  description: 'Условия отбора федеративных связей',
})
export class FederationLinksFilterInputDTO {
  @Field(() => IntercoopLinkStatus, { nullable: true, description: 'Отбор по состоянию связи' })
  status?: IntercoopLinkStatus | null;

  @Field(() => String, { nullable: true, description: 'Отбор по коду подключённого приложения' })
  app?: string | null;

  @Field(() => String, { nullable: true, description: 'Поиск по имени аккаунта или названию кооператива' })
  search?: string | null;
}

@InputType('FederationEdgeKeyInput', {
  description: 'Обращение к конкретному ребру федерации по ключу',
})
export class FederationEdgeKeyInputDTO {
  @Field(() => String, { description: 'Уникальный ключ федеративного ребра' })
  edgeKey!: string;
}

@InputType('FederationProposeLinkInput', {
  description: 'Параметры предложения о создании федеративной связи для вынесения на Совет',
})
export class FederationProposeLinkInputDTO {
  @Field(() => String, { description: 'Идентификатор блокчейн-подсети партнёра' })
  peerChainId!: string;

  @Field(() => String, { description: 'Учётное имя кооператива-партнёра' })
  peerAccount!: string;

  @Field(() => String, { description: 'Публичный адрес межкооперативного шлюза партнёра' })
  endpointUrl!: string;

  @Field(() => String, { description: 'Адрес публичной ноды чтения подсети партнёра' })
  peerRpcUrl!: string;

  @Field(() => IntercoopManifestMode, { description: 'Режим проверки манифеста совместимости' })
  manifestMode!: IntercoopManifestMode;

  @Field(() => String, { description: 'Контрольный хэш манифеста совместимости' })
  manifestHash!: string;

  @Field(() => Int, { description: 'Минимальная согласованная версия протокола' })
  protocolMin!: number;

  @Field(() => Int, { description: 'Максимальная согласованная версия протокола' })
  protocolMax!: number;

  @Field(() => String, { description: 'Сумма лимита открытого сальдо (0 — режим предоплаты)' })
  openBalanceLimitAmount!: string;

  @Field(() => String, { description: 'Код государственной учётной валюты ребра (например, RUB)' })
  accountingUnit!: string;

  @Field(() => String, { nullable: true, description: 'Хэш заранее подписанного заявления при наличии' })
  statementDocHash?: string | null;
}

@InputType('FederationEnableAppInput', {
  description: 'Параметры подключения и аттестации прикладного приложения на активном ребре',
})
export class FederationEnableAppInputDTO {
  @Field(() => String, { description: 'Ключ активного федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Код подключаемого прикладного приложения' })
  app!: string;

  @Field(() => String, { description: 'Согласованная версия формата обмена данными приложения' })
  dtoVersion!: string;

  @Field(() => String, { description: 'Хэш подписанной оферты целевой потребительской программы' })
  offerDocHash!: string;
}

@InputType('FederationGovernanceProposalInput', {
  description: 'Параметры вынесения паузы, возобновления или выхода из связи на Совет кооператива',
})
export class FederationGovernanceProposalInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { nullable: true, description: 'Обоснование решения для повестки Совета' })
  reason?: string | null;

  @Field(() => String, { nullable: true, description: 'Хэш заранее подписанного заявления при наличии' })
  statementDocHash?: string | null;
}

@InputType('FederationLedgerEntriesFilterInput', {
  description: 'Условия отбора построчных записей обязательств по ребру',
})
export class FederationLedgerEntriesFilterInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Идентификатор закрытого периода (если не указан — все записи ребра)',
  })
  periodId?: string | null;

  @Field(() => String, { nullable: true, description: 'Отбор по коду приложения' })
  app?: string | null;
}

@InputType('FederationReconciliationFilterInput', {
  description: 'Условия отбора расчётных периодов и Актов сверки по ребру',
})
export class FederationReconciliationFilterInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => IntercoopReconciliationStatus, { nullable: true, description: 'Отбор по состоянию периода' })
  status?: IntercoopReconciliationStatus | null;
}

@InputType('FederationInitiateReconciliationInput', {
  description: 'Параметры формирования двустороннего Акта сверки за расчётный период',
})
export class FederationInitiateReconciliationInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Наименование закрываемого расчётного периода (например, 2026-12)' })
  periodId!: string;

  @Field(() => Boolean, {
    nullable: true,
    description: 'Направить Акт сверки партнёру для встречного подписания сразу',
  })
  notifyPeer?: boolean | null;
}

@InputType('FederationFinalizeReconciliationInput', {
  description: 'Параметры фиксации подписанного обеими сторонами Акта сверки в цепи',
})
export class FederationFinalizeReconciliationInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Наименование закрываемого расчётного периода' })
  periodId!: string;
}

@InputType('FederationRecordSettlementInput', {
  description: 'Реквизиты банковского погашения нетто-сальдо по закрытому расчётному периоду',
})
export class FederationRecordSettlementInputDTO {
  @Field(() => String, { description: 'Ключ федеративного ребра' })
  edgeKey!: string;

  @Field(() => String, { description: 'Наименование расчётного периода' })
  periodId!: string;

  @Field(() => IntercoopObligationDirection, { description: 'Направление банковского платежа' })
  direction!: IntercoopObligationDirection;

  @Field(() => String, { description: 'Сумма банковского погашения' })
  amount!: string;

  @Field(() => String, { description: 'Код учётной валюты платежа' })
  unit!: string;

  @Field(() => String, { description: 'Номер и дата банковского платёжного поручения' })
  settlementReference!: string;
}
