import { Injectable, Inject } from '@nestjs/common';
import { BLOCKCHAIN_PORT, BlockchainPort } from '~/domain/common/ports/blockchain.port';
import config from '~/config/config';
import { Cooperative, SovietContract } from 'cooptypes';
import type { AgendaWithDocumentsDomainInterface } from '~/domain/agenda/interfaces/agenda-with-documents-domain.interface';
import { BlockchainActionHistoryService } from '~/domain/parser/services/blockchain-action-history.service';
import type { VotingAgendaDomainInterface } from '~/domain/agenda/interfaces/voting-agenda-domain.interface';
import { DocumentPackageAggregator } from '~/domain/document/aggregators/document-package.aggregator';
import type { DocumentPackageBatchContext } from '~/domain/document/aggregators/document-package-v1.aggregator';

@Injectable()
export class AgendaInteractor {
  constructor(
    private readonly documentPackageAggregator: DocumentPackageAggregator,
    @Inject(BLOCKCHAIN_PORT) private readonly blockchainPort: BlockchainPort,
    private readonly actionHistory: BlockchainActionHistoryService
  ) {}

  async getAgenda(): Promise<AgendaWithDocumentsDomainInterface[]> {
    // Шаг 1: Загрузить повестку дня одним батч-запросом newsubmitted
    const agenda = await this.loadQuestion(config.coopname);
    if (agenda.length === 0) return [];

    // Шаг 2: Предзагрузить newdecision/newact/newlink для всех пакетов тремя батч-запросами
    // вместо 3×N последовательных запросов к blockchain_actions.
    const packages = agenda
      .map(({ action }) => String(action.data?.package ?? '').toUpperCase())
      .filter(Boolean);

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

    const decisionsByPackage = new Map<string, Cooperative.Blockchain.IAction>();
    for (const act of decisionActions) {
      const key = String(act.data?.package ?? '').toUpperCase();
      // Действия уже отсортированы по block_num DESC — первое встреченное и есть последнее.
      if (key && !decisionsByPackage.has(key)) decisionsByPackage.set(key, act);
    }

    const actsByPackage = new Map<string, Cooperative.Blockchain.IAction[]>();
    for (const act of actActions) {
      const key = String(act.data?.package ?? '').toUpperCase();
      if (!key) continue;
      const list = actsByPackage.get(key);
      if (list) list.push(act);
      else actsByPackage.set(key, [act]);
    }

    const linksByPackage = new Map<string, Cooperative.Blockchain.IAction[]>();
    for (const act of linkActions) {
      const key = String(act.data?.package ?? '').toUpperCase();
      if (!key) continue;
      const list = linksByPackage.get(key);
      if (list) list.push(act);
      else linksByPackage.set(key, [act]);
    }

    const batchContext: DocumentPackageBatchContext = {
      decisionsByPackage,
      actsByPackage,
      linksByPackage,
      accountCache: new Map(),
    };

    // Шаг 3: Построить пакеты документов параллельно, сохраняя порядок повестки
    const built = await Promise.all(
      agenda.map(async ({ action, table }) => {
        const documents = await this.documentPackageAggregator.buildDocumentPackageAggregate(action, batchContext);
        // Проверяем наличие заявления, прежде чем добавлять в комплексную повестку
        // Делаем только потому что в локальной разработке заявлений после перезапуска блокчейна может и не быть в истории цепочки,
        // а это ломает отображение на фронте. При нормальных условиях заявление всегда должно быть.
        if (!documents.statement?.documentAggregate) return null;
        return { table, action, documents };
      })
    );

    return built.filter((item): item is AgendaWithDocumentsDomainInterface => item !== null);
  }

  /**
   * Загружает повестку дня (agenda) на основании решений и связанных действий.
   */
  async loadQuestion(coopname: string): Promise<VotingAgendaDomainInterface[]> {
    // Загружаем таблицу решений
    const decisions = (await this.blockchainPort.getAllRows(
      SovietContract.contractName.production,
      coopname,
      'decisions'
    )) as SovietContract.Tables.Decisions.IDecision[];

    if (decisions.length === 0) return [];

    const hashes = decisions.map((d) => String(d.hash).toUpperCase()).filter(Boolean);
    const submittedActions = await this.actionHistory.findByPackages(
      SovietContract.contractName.production,
      SovietContract.Actions.Registry.NewSubmitted.actionName,
      hashes
    );

    // Действия отсортированы по block_num DESC: берём последнее действие на каждый пакет.
    const latestByPackage = new Map<string, Cooperative.Blockchain.IAction>();
    for (const action of submittedActions) {
      const key = String(action.data?.package ?? '').toUpperCase();
      if (key && !latestByPackage.has(key)) latestByPackage.set(key, action);
    }

    const agenda: VotingAgendaDomainInterface[] = [];
    for (const decision of decisions) {
      const action = latestByPackage.get(String(decision.hash).toUpperCase());
      if (action) {
        agenda.push({
          table: decision,
          action,
        });
      }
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
    const decisions = (await this.blockchainPort.getAllRows(
      SovietContract.contractName.production,
      coopname,
      'decisions'
    )) as SovietContract.Tables.Decisions.IDecision[];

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

    const documents = await this.documentPackageAggregator.buildDocumentPackageAggregate(action);
    // Тот же фильтр, что в getAgenda: без агрегата заявления пункт не отображается.
    if (!documents.statement?.documentAggregate) return null;

    return { table: decision, action, documents };
  }
}
