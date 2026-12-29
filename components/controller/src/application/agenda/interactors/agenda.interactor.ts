import { Injectable, Inject } from '@nestjs/common';
import { SOVIET_BLOCKCHAIN_PORT, SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import config from '~/config/config';
import { Cooperative, SovietContract } from 'cooptypes';
import type { AgendaWithDocumentsDomainInterface } from '~/domain/agenda/interfaces/agenda-with-documents-domain.interface';
import { BlockchainActionHistoryService } from '~/domain/parser/services/blockchain-action-history.service';
import type { VotingAgendaDomainInterface } from '~/domain/agenda/interfaces/voting-agenda-domain.interface';
import { DocumentPackageAggregator } from '~/domain/document/aggregators/document-package.aggregator';
import type { DocumentPackageBatchContext } from '~/domain/document/aggregators/document-package-v1.aggregator';

/** Ограничивает число одновременно собираемых пакетов, чтобы повестка из 50+ вопросов не забивала пул PG. */
const AGENDA_BUILD_CONCURRENCY = 6;

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

/** Группирует действия по `data.package` в верхнем регистре, сохраняя порядок (block_num DESC). */
function groupActionsByPackage(
  actions: Cooperative.Blockchain.IAction[]
): Map<string, Cooperative.Blockchain.IAction[]> {
  const map = new Map<string, Cooperative.Blockchain.IAction[]>();
  for (const act of actions) {
    const key = String(act.data?.package ?? '').toUpperCase();
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(act);
    else map.set(key, [act]);
  }
  return map;
}

/** Берёт последнее действие (`block_num DESC` → первое встреченное) по каждому `data.package`. */
function latestActionsByPackage(
  actions: Cooperative.Blockchain.IAction[]
): Map<string, Cooperative.Blockchain.IAction> {
  const map = new Map<string, Cooperative.Blockchain.IAction>();
  for (const act of actions) {
    const key = String(act.data?.package ?? '').toUpperCase();
    if (key && !map.has(key)) map.set(key, act);
  }
  return map;
}

@Injectable()
export class AgendaInteractor {
  constructor(
    private readonly documentPackageAggregator: DocumentPackageAggregator,
    @Inject(SOVIET_BLOCKCHAIN_PORT) private readonly sovietBlockchainPort: SovietBlockchainPort,
    private readonly actionHistory: BlockchainActionHistoryService
  ) {}

  async getAgenda(): Promise<AgendaWithDocumentsDomainInterface[]> {
    // Шаг 1: Загрузить повестку дня одним батч-запросом newsubmitted
    const agenda = await this.loadQuestion(config.coopname);
    if (agenda.length === 0) return [];

    // Шаг 2: Предзагрузить newdecision/newact/newlink для всех пакетов тремя батч-запросами
    const packages = agenda
      .map(({ action }) => String(action.data?.package ?? '').toUpperCase())
      .filter(Boolean);
    const batchContext = await this.loadBatchContext(packages);

    // Шаг 3: Построить пакеты документов с ограниченной конкурентностью, сохраняя порядок повестки
    const built = await mapWithConcurrency(agenda, AGENDA_BUILD_CONCURRENCY, async ({ action, table }) => {
      const documents = await this.documentPackageAggregator.buildDocumentPackageAggregate(action, batchContext);
      if (!documents.statement?.documentAggregate) return null;
      return { table, action, documents };
    });

    return built.filter((item): item is AgendaWithDocumentsDomainInterface => item !== null);
  }

  private async loadBatchContext(packages: string[]): Promise<DocumentPackageBatchContext> {
    const [decisionActions, actActions, linkActions] = await Promise.all([
      this.actionHistory.findByPackages(
        SovietContract.contractName.production,
        SovietContract.Actions.Registry.NewDecision.actionName,
        packages
      ),
      this.actionHistory.findByPackages(
        SovietContract.contractName.production,
        SovietContract.Actions.Registry.NewAct.actionName,
        packages
      ),
      this.actionHistory.findByPackages(
        SovietContract.contractName.production,
        SovietContract.Actions.Registry.NewLink.actionName,
        packages
      ),
    ]);

    return {
      decisionsByPackage: latestActionsByPackage(decisionActions),
      actsByPackage: groupActionsByPackage(actActions),
      linksByPackage: groupActionsByPackage(linkActions),
      accountCache: new Map(),
      agreementDocCache: new Map(),
    };
  }

  /**
   * Загружает повестку дня (agenda) на основании решений и связанных действий.
   */
  async loadQuestion(coopname: string): Promise<VotingAgendaDomainInterface[]> {
    const decisions = await this.sovietBlockchainPort.getDecisions(coopname);

    if (decisions.length === 0) return [];

    const hashes = decisions.map((d) => (d.hash ? String(d.hash).toUpperCase() : '')).filter(Boolean);
    const submittedActions = await this.actionHistory.findByPackages(
      SovietContract.contractName.production,
      SovietContract.Actions.Registry.NewSubmitted.actionName,
      hashes
    );
    const latestByPackage = latestActionsByPackage(submittedActions);

    const agenda: VotingAgendaDomainInterface[] = [];
    for (const decision of decisions) {
      const action = latestByPackage.get(String(decision.hash).toUpperCase());
      if (action) agenda.push({ table: decision, action });
    }
    return agenda;
  }

  /**
   * Собирает ОДИН пункт повестки по хэшу документа-заявления. Нужен сразу после
   * публикации свободного решения: возвращаем только что созданный вопрос фронту
   * немедленно, без ожидания общего поллинга. Возвращает null, пока парсер ещё не
   * проиндексировал действие newsubmitted или документ-заявление — тогда
   * вызывающая сторона повторит попытку через паузу.
   */
  async getAgendaItemByHash(coopname: string, hash: string): Promise<AgendaWithDocumentsDomainInterface | null> {
    const target = String(hash).toUpperCase();

    // decision появляется на чейне почти мгновенно после публикации.
    const decisions = await this.sovietBlockchainPort.getDecisions(coopname);

    const decision = decisions.find((d) => String(d.hash).toUpperCase() === target);
    if (!decision) return null;

    // action newsubmitted индексируется парсером с лагом (~2 c) — пока его нет,
    // вернём null, и вызывающая сторона повторит тик.
    const action = await this.actionHistory.findLast({
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Registry.NewSubmitted.actionName,
      data: { package: target },
    });
    if (!action) return null;

    return this.buildSingleAgendaItem(decision, action);
  }

  /**
   * Собирает ОДИН пункт повестки по номеру решения `decision_id` (или null,
   * если решение утверждено, отклонено или срок истёк). Читает одну строку
   * `soviet::decisions` по первичному ключу, не перечитывая всю повестку.
   */
  async getAgendaItemById(coopname: string, decisionId: number): Promise<AgendaWithDocumentsDomainInterface | null> {
    if (!Number.isInteger(decisionId) || decisionId <= 0) return null;
    const decision = await this.sovietBlockchainPort.getDecision(coopname, String(decisionId));
    if (!decision) return null;

    const target = decision.hash ? String(decision.hash).toUpperCase() : '';
    if (!target) return null;

    const action = await this.actionHistory.findLast({
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Registry.NewSubmitted.actionName,
      data: { package: target },
    });
    if (!action) return null;

    return this.buildSingleAgendaItem(decision, action);
  }

  /**
   * Число вопросов повестки, по которым член совета ещё не голосовал.
   * Читает только таблицу `soviet::decisions` без сборки пакетов документов.
   */
  async getUnvotedCount(coopname: string, username: string): Promise<number> {
    if (!username) return 0;
    const decisions = await this.sovietBlockchainPort.getDecisions(coopname);
    return decisions.filter((d) => !d.votes_for.includes(username) && !d.votes_against.includes(username)).length;
  }

  private async buildSingleAgendaItem(
    decision: SovietContract.Tables.Decisions.IDecision,
    action: Cooperative.Blockchain.IAction
  ): Promise<AgendaWithDocumentsDomainInterface | null> {
    const documents = await this.documentPackageAggregator.buildDocumentPackageAggregate(action, {
      accountCache: new Map(),
      agreementDocCache: new Map(),
    });
    // Тот же фильтр, что в getAgenda: без агрегата заявления пункт не отображается.
    if (!documents.statement?.documentAggregate) return null;

    return { table: decision, action, documents };
  }
}
