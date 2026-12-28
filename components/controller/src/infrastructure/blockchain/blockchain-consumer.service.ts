// infrastructure/blockchain/blockchain-consumer.service.ts

import { Inject, Injectable, OnModuleInit, OnModuleDestroy, Optional } from '@nestjs/common';
import { ChainDeltaWaiterService } from './chain-delta-waiter.service';
import { ActionReleaseGate } from './action-release-gate.service';
import { ParserClient, type ParserEvent } from '@coopenomics/parser2';
import { IAction, IDelta } from '~/types/common';
import { BillingContract } from 'cooptypes';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { EventsService } from '~/infrastructure/events/events.service';
import { ParserInteractor } from '~/domain/parser/interactors/parser.interactor';
import { ForkRegistryService } from '~/shared/sync/fork';
import { computeActionEventId, computeDeltaEventId, computeForkEventId } from './event-id.util';
import { mapParserActionToIAction, mapParserDeltaToIDelta } from './parser2-event.mapper';
import { isDeltaOwnedByCoop } from './delta-ownership';
import { BILLING_TANK_BALANCE_EVENT, tankBalanceOf } from '~/domain/billing/events/tank-balance.event';
import { runInChainDispatch } from './chain-dispatch-context';
import { ChainChangesService } from './chain-changes.service';
import { config } from '~/config';
import { AppsBusOutboxService } from '../apps-bus/apps-bus-outbox.service';
import { APPS_BUS_FORK_EVENT, AppsBusTopic } from '../apps-bus/apps-bus.types';
import { PermissionHistorySyncService } from './services/permission-history-sync.service';

// Действия, в данных которых нет кооператива: они общие для сети и нужны каждому узлу.
const ACTION_EXCEPTIONS = {
  'eosio.token': ['transfer', 'issue'],
  // Новая редакция шаблона документа выходит сразу для всей сети (область `draft`), а
  // уведомить о ней председателя обязан каждый кооператив: без исключения действие
  // отбрасывалось как «чужое», и уведомление не уходило вовсе (C28-85, находка 53).
  draft: ['upversion'],
};

/**
 * Потребление событий блокчейна из parser2 (@coopenomics/parser2).
 *
 * Транспорт: единственный — ParserClient поверх Redis Stream parser2
 * (`ce:parser2:<chain_id>:events`). Старый самодельный consumer поверх стрима
 * `notifications` (его писал parser1, components/parser) удалён. Никаких флагов и
 * параллельной работы двух движков: либо контроллер работает на parser2, либо нет.
 *
 * ParserClient берёт на себя то, что раньше делала ручная обвязка консьюмера:
 * consumer-group, XREADGROUP/XACK, single-active-lock, recover-own-pending,
 * dead-letter после N провалов, XTRIM. Контроллеру остаётся только обработка.
 *
 * event_id (дедуп, INV-09) вычисляется локально из полей события — формат
 * action/delta (см. event-id.util.ts). parser2 кладёт свой event_id в событие,
 * но контроллер ведёт собственный consumer_dedup в привычном формате.
 *
 * Обработчики processAction/processDelta/processFork не изменились при смене
 * транспорта — маппер переводит ParserEvent → IDelta/IAction (DEC-T09).
 */
@Injectable()
export class BlockchainConsumerService implements OnModuleInit, OnModuleDestroy {
  /** Имя подписки = имя consumer-group parser2. Детерминировано по кооперативу. */
  private readonly subscriptionId = `controller-${config.coopname}`;

  /** Пауза перед переподключением, если поток ParserClient неожиданно упал. */
  private readonly reconnectDelayMs = 5000;

  private client?: ParserClient;
  private running = false;

  constructor(
    private readonly logger: WinstonLoggerService,
    private readonly eventsService: EventsService,
    private readonly parserInteractor: ParserInteractor,
    private readonly forkRegistry: ForkRegistryService,
    private readonly deltaWaiter: ChainDeltaWaiterService,
    private readonly actionGate: ActionReleaseGate,
    // Необязательна: тесты потребителя собирают его без ленты.
    @Optional() @Inject(ChainChangesService) private readonly chainChanges: ChainChangesService | null = null,
    // Шина событий приложений каталога (487-42). Необязательна: тесты потребителя собирают его без шины.
    @Optional() @Inject(AppsBusOutboxService) private readonly appsBus: AppsBusOutboxService | null = null,
    // Синхронизация локальной истории ключей аккаунтов кооператива (35E-1). Необязательна для тестов потребителя.
    @Optional()
    @Inject(PermissionHistorySyncService)
    private readonly permissionHistorySync: PermissionHistorySyncService | null = null
  ) {
    this.logger.setContext(BlockchainConsumerService.name);
  }

  async onModuleInit() {
    this.logger.log('Инициализация потребителя событий parser2');
    this.running = true;
    this.actionGate.setActive(true);
    // Не await: цикл живёт всё время работы приложения.
    void this.runConsumeLoop();
  }

  async onModuleDestroy() {
    this.logger.log('Остановка потребителя событий parser2');
    this.running = false;
    this.actionGate.setActive(false);
    if (this.client) {
      await this.client.close().catch((e) => this.logger.error(`Ошибка close ParserClient: ${e?.message}`, e?.stack));
    }
  }

  /**
   * Внешний цикл: держит подписку живой. Если поток ParserClient завершился с
   * ошибкой (обрыв Redis и т.п.) — пауза и переподключение, пока сервис running.
   */
  private async runConsumeLoop(): Promise<void> {
    while (this.running) {
      try {
        await this.consume();
      } catch (err: any) {
        this.logger.error(`Поток ParserClient прерван: ${err?.message}`, err?.stack);
      }
      if (this.client) {
        await this.client.close().catch(() => undefined);
        this.client = undefined;
      }
      if (this.running) {
        // timing: backoff — пауза перед переподключением упавшего потока parser2.
        await new Promise((r) => setTimeout(r, this.reconnectDelayMs));
        this.logger.warn('Переподключение к parser2…');
      }
    }
  }

  /**
   * Один проход подписки. Управляем генератором вручную: it.next() подтверждает
   * (XACK внутри ParserClient) успешно обработанное событие, it.throw(err) при
   * ошибке обработчика запускает учёт провалов parser2 (PEL-retry / dead-letter
   * после порога) — событие НЕ ACK'ается молча. Наивный `for await` тут неверен:
   * проброс из тела вызывает iterator.return(), catch вокруг yield не срабатывает,
   * и одна ошибка убила бы консьюмер.
   */
  private async consume(): Promise<void> {
    this.client = new ParserClient({
      subscriptionId: this.subscriptionId,
      // Без фильтров: получаем все события, фильтрация по coopname — в processDelta/processAction.
      //
      // Точка старта — начало стрима, а не его конец ('last_known' = '$').
      // Индексер читает цепь быстрее, чем поднимается приложение, поэтому к
      // моменту первой подписки в стриме уже лежат события первых блоков:
      // с '$' они не были бы прочитаны никогда, и состояние из них (участники,
      // совет, кошельки) в базу бы не попало. Прежний консьюмер создавал группу
      // ровно с '0' по той же причине. Повторной обработки это не вызывает:
      // точка чтения группы живёт в Redis, а каждое событие проходит dedup-gate
      // по event_id.
      startFrom: 0,
      redis: {
        url: `redis://${config.redis.host}:${config.redis.port}`,
        password: config.redis.password || undefined,
      },
      chain: { id: config.blockchain.id },
      // Жизненным циклом управляет NestJS (onModuleDestroy), не SIGTERM-хуки parser2.
      noSignalHandlers: true,
    });

    this.logger.log(`Подписка parser2 "${this.subscriptionId}" на цепь ${config.blockchain.id}`);

    const iterator = this.client.stream();
    let result = await iterator.next();
    while (!result.done && this.running) {
      try {
        // Транзакции из обработчиков не ждут разбора блока — см. chain-dispatch-context.ts.
        const event = result.value;
        await runInChainDispatch(() => this.handleEvent(event));
        result = await iterator.next(); // успех → XACK внутри ParserClient
      } catch (err: any) {
        this.logger.error(`Ошибка обработки события parser2: ${err?.message}`, err?.stack);
        result = await iterator.throw(err); // провал → FailureTracker / dead-letter parser2
      }
    }
  }

  /**
   * Диспетчеризация события parser2 на обработчики контроллера.
   * native-delta контроллер не потребляет (нет легаси-пути) — пропускаем.
   *
   * fork-event (Story 4.1, AC INV-09): dedup-gate в handleEvent — повторно
   * доставленный fork с уже отмеченным event_id делает ранний return. Иначе
   * runAll/deleteAfterBlock/saveFork выполнятся повторно, что для ForkEntity
   * без UNIQUE-constraint породит дубль и нагрузку на репозитории syncer'ов.
   * markApplied идёт ПОСЛЕ успешного processFork (порядок симметричен dispatch'у
   * action/delta: save → mark, иначе сбой между save и mark = silent loss).
   */
  private async handleEvent(event: ParserEvent): Promise<void> {
    // События идут строго по порядку блоков: взяли событие блока B — всё из
    // более ранних блоков уже разобрано, их действия можно выпускать в шину.
    const blockNum = (event as { block_num?: number }).block_num;
    if (typeof blockNum === 'number') this.actionGate.onBlockSeen(blockNum);

    switch (event.kind) {
      case 'action':
        return this.processAction(mapParserActionToIAction(event));
      case 'delta':
        return this.processDelta(mapParserDeltaToIDelta(event));
      case 'fork': {
        // event_id вычисляем локально в controller-формате (chain:fork:...), а НЕ
        // берём event.event_id из parser2 (его формат chain:f:...) — иначе в
        // consumer_dedup смешаются две формулы, и дедуп между controller и
        // транспортом расползётся. См. event-id.util.ts.
        const eventId = computeForkEventId(event.chain_id, event.forked_from_block, event.new_head_block_id);
        if (await this.parserInteractor.isEventApplied(eventId)) {
          this.logger.debug(`Fork-дубликат пропущен (no-op): ${eventId}`);
          return;
        }
        await this.processFork(event.forked_from_block, eventId);
        await this.parserInteractor.markEventApplied(eventId, event.forked_from_block);
        return;
      }
      case 'native-delta': {
        if (event.table === 'permission' && this.permissionHistorySync) {
          await this.permissionHistorySync.handleNativePermissionDelta(event);
        }
        return;
      }
      default:
        this.logger.warn(`Неизвестный тип события parser2: ${JSON.stringify(event)}`);
    }
  }

  /**
   * Обработка действия (action) из блокчейна
   * Выполняет минимальную предварительную фильтрацию, сохраняет в базу и
   * с задержкой публикует событие во внутреннюю шину.
   *
   * Порядок writes: сохранение → ACK (по возврату из handleEvent) →
   * отложенный emit — когда блок действия разобран целиком (ActionReleaseGate). Отложен он
   * чтобы дельты, попавшие в стрим из того же блока что и action, успели
   * пройти обработчики и прописаться в БД ДО того, как обработчики action
   * полезут читать состояние (например, ClearanceManagementInteractor по
   * apprvappndx ищет appendix в capital_appendixes — без задержки гонится
   * с дельтой capital::appendixes того же блока). См. задачу #53.
   *
   * Ошибка saveAction бросается наверх в consume → событие НЕ подтверждается
   * (iterator.throw → parser2 учитывает провал). Emit'ится только сохранённое.
   */
  private async processAction(action: IAction): Promise<void> {
    if (action.receiver != action.account) {
      return;
    }
    this.logger.debug(`Обработка действия: ${action.name} от ${action.account}: ${JSON.stringify(action.data)}`);
    await this.processActionDelayed(action);
  }

  private async processActionDelayed(action: IAction): Promise<void> {
    // Проверяем, является ли действие исключением
    const isException = this.isActionException(action.account, action.name);

    // На хабе (BILLING_HUB_MODE) actions контракта billing приходят от ВСЕХ
    // коопов-спиц, где data.coopname != собственный coopname хаба. Их нельзя
    // отбрасывать фильтром coopname — иначе BillingConversionListener никогда
    // не получит converttoaxn партнёрских коопов. Хаб — единая точка учёта
    // биллинга, поэтому сохраняем и публикуем все billing-actions.
    const isBillingHubAction =
      config.billing.hub_mode && action.account === BillingContract.contractName.production;

    // Если не исключение и нет coopname - пропускаем
    if (!isException && !isBillingHubAction && action.data?.coopname !== config.coopname) {
      this.logger.debug(`Skipping action: ${action.account}::${action.name} - wrong coopname`);
      return;
    }

    // Idempotency: признак уникальности события (INV-09). Повторно доставленное
    // событие с уже отмеченным event_id игнорируется как no-op.
    const eventId = computeActionEventId(action);
    if (await this.parserInteractor.isEventApplied(eventId)) {
      this.logger.debug(`Action-дубликат пропущен (no-op): ${eventId}`);
      return;
    }

    try {
      // Сохраняем действие в базу данных через интерактор
      await this.parserInteractor.saveAction(action);
      // Уровень log, а не debug: это единственная строка, по которой на проде
      // видно, что транспорт живой и что именно поймано. Шума не создаёт —
      // сюда доходят только действия, прошедшие фильтры receiver == account
      // (иначе одно действие логировалось бы по разу на каждого нотифицируемого)
      // и coopname == нашего кооператива.
      this.logger.log(
        `Действие поймано: ${action.account}::${action.name} (блок ${action.block_num}, seq ${action.global_sequence})`
      );
    } catch (error: any) {
      this.logger.error(`Не удалось сохранить действие ${action.account}::${action.name}: ${error.message}`, error.stack);
      throw error; // Перебрасываем ошибку чтобы событие не было подтверждено
    }

    // Событие для приложений каталога сохраняется ДО отметки в consumer_dedup:
    // упавшее здесь ядро получит действие повторно, и строка шины не потеряется.
    await this.appsBus?.stage({
      topic: AppsBusTopic.CHAIN,
      eventId,
      type: `action::${action.account}::${action.name}`,
      subject: action.account,
      blockNum: Number(action.block_num),
      data: action,
    });

    // Метка в consumer_dedup ПОСЛЕ save, ДО отложенного emit.
    // block_num пишем для последующего deleteAfterBlock на форке (Story 4.1).
    await this.parserInteractor.markEventApplied(eventId, action.block_num);

    // Публикуем, когда блок действия разобран целиком: обработчики action читают
    // состояние, которое пишут дельты того же блока (capital_appendixes,
    // capital_projects, …). Прежде вместо этого стояла пауза в 3 секунды
    // (DEC-007); теперь — по факту следующего блока или простоя потока.
    // saveAction уже выполнен, так что данные не потеряем; откладываем только emit.
    const eventName = `action::${action.account}::${action.name}`;
    const queuedAt = Date.now();
    this.actionGate.enqueue(action.block_num, () => {
      this.eventsService.emit(eventName, action);
      // Приложения получают действие в тот же момент, что слушатели ядра: блок разобран целиком.
      void this.appsBus?.release(eventId);
      this.logger.debug(
        `Действие опубликовано в событийную шину: ${eventName} с sequence ${action.global_sequence} (через ${Date.now() - queuedAt} мс)`
      );
    });
  }

  private isActionException(account: string, actionName: string): boolean {
    const accountExceptions = ACTION_EXCEPTIONS[account];
    if (!accountExceptions) return false;

    // Если есть звездочка - все действия исключение
    if (accountExceptions.includes('*')) return true;

    // Проверяем конкретное действие
    return accountExceptions.includes(actionName);
  }

  /**
   * Обработка дельты (delta) из блокчейна
   * Выполняет минимальную предварительную фильтрацию, сохраняет в базу и публикует событие во внутреннюю шину.
   *
   * Ошибка saveDelta поднимается наверх в consume → событие остаётся pending в
   * consumer-group parser2 (iterator.throw). См. processAction — тот же контракт.
   */
  private async processDelta(delta: IDelta): Promise<void> {
    this.logger.debug(`Обработка дельты: ${delta.table} от ${delta.code}`);
    await this.processDeltaDelayed(delta);
  }

  private async processDeltaDelayed(delta: IDelta): Promise<void> {
    // Пропускаем дельту, если она не относится к нашему кооперативу. Правило
    // принадлежности вместе со всеми исключениями из него живёт в
    // delta-ownership: обычные таблицы называют кооператив в value.coopname
    // либо в scope, реестр шаблонов принадлежит платформе целиком, а реестр
    // кооперативов сети — полю username.
    if (!isDeltaOwnedByCoop(delta, config.coopname)) {
      // Узел-хаб следит за баками AXON кооперативов (28.11.2026). Остаток
      // токена лежит в области самого аккаунта и под правило принадлежности не
      // подходит. Дельта не сохраняется: это чужое состояние. Хабу объявляется
      // только событие остатка, пополнение бака он решает сам.
      const tank = config.billing.hub_mode ? tankBalanceOf(delta, config.blockchain.root_symbol) : null;
      if (tank) this.eventsService.emit(BILLING_TANK_BALANCE_EVENT, tank);
      return;
    }

    // Idempotency: признак уникальности события (INV-09).
    const eventId = computeDeltaEventId(delta);
    if (await this.parserInteractor.isEventApplied(eventId)) {
      this.logger.debug(`Дельта-дубликат пропущена (no-op): ${eventId}`);
      return;
    }

    try {
      // Сохраняем дельту в базу данных через интерактор
      await this.parserInteractor.saveDelta(delta);
      // present=false — запись стёрта из он-чейн таблицы (терминальный переход),
      // это стоит видеть отдельно: по логу иначе не отличить правку от удаления.
      this.logger.log(
        `Дельта сохранена: ${delta.code}::${delta.table}#${delta.primary_key} ` +
          `(блок ${delta.block_num}${delta.present === false ? ', удаление' : ''})`
      );
    } catch (error: any) {
      this.logger.error(`Не удалось сохранить дельту ${delta.code}::${delta.table}: ${error.message}`, error.stack);
      throw error; // Перебрасываем ошибку чтобы событие не было подтверждено
    }

    // Событие для приложений каталога сохраняется ДО отметки в consumer_dedup
    // (см. processActionDelayed); выпускается после слушателей ядра.
    await this.appsBus?.stage({
      topic: AppsBusTopic.CHAIN,
      eventId,
      type: `delta::${delta.code}::${delta.table}`,
      subject: `${delta.code}::${delta.table}#${delta.primary_key}`,
      blockNum: Number(delta.block_num),
      data: delta,
    });

    // Метка в consumer_dedup ПОСЛЕ save. Если markApplied упадёт — consume
    // пробросит ошибку, событие останется pending и переиграется (saveDelta
    // идемпотентен через block_num-guard, mark — через ON CONFLICT DO NOTHING).
    // block_num пишем для последующего deleteAfterBlock на форке (Story 4.1).
    await this.parserInteractor.markEventApplied(eventId, delta.block_num);

    // Публикуем событие во внутреннюю шину и ждём её слушателей (проекции в
    // базе) — но не дольше барьера: медленный слушатель не должен вставать
    // поперёк разбора цепи. Потом будим мутации, ждущие это изменение: к этому
    // моменту проекции уже записаны, и ответ собирается из свежих данных
    // (ADR-009, DEC-T10). Ошибка слушателя, как и раньше, событие не держит.
    const eventName = `delta::${delta.code}::${delta.table}`;
    try {
      const settled = await this.eventsService.emitAsyncWithTimeout(eventName, delta, config.blockchain.delta_listeners_barrier_ms);
      if (!settled) {
        this.logger.warn(`Слушатели ${eventName} не уложились в ${config.blockchain.delta_listeners_barrier_ms} мс — идём дальше`);
      }
    } catch (error: any) {
      this.logger.error(`Слушатель ${eventName} упал: ${error?.message ?? error}`, error?.stack);
    }
    this.deltaWaiter.wake(delta);
    // Сигнал столам — после слушателей: по нему читают уже записанное.
    await this.chainChanges?.publish(delta);
    // Приложениям каталога — после слушателей ядра: проекции ядра уже записаны.
    await this.appsBus?.release(eventId);

    this.logger.debug(`Дельта опубликована в событийную шину: ${eventName} с primary_key ${delta.primary_key}`);
  }

  /**
   * Обработка форка (fork) из блокчейна (ADR-005).
   *
   * Порядок шагов (контрактный):
   *   1) ForkRegistry.runAll(blockNum) — sequential откат сущностей всех syncer'ов.
   *      Любая ошибка re-throw, parser2 не ACK'нет, повторная доставка пересыграет.
   *   2) consumer_dedup.deleteAfterBlock(blockNum) — очистка дедупа отрезанной ветки.
   *      Делается ПОСЛЕ успешного rollback (иначе при сбое syncer'ов мы потеряем
   *      возможность повторить весь форк по тому же event_id).
   *   3) saveFork(blockNum) — фиксация форка для аудита и future-pool re-submit (Epic 5).
   *
   * INV-T03: к моменту, когда handleEvent resolves и parser2 берёт следующее событие,
   * вся цепочка rollback завершена (sequential XREADGROUP = natural barrier).
   */
  private async processFork(block_num: number, forkEventId?: string | null): Promise<void> {
    this.logger.log(`Обработка форка на блоке ${block_num} (eventId=${forkEventId ?? 'n/a'}): запуск ForkRegistry rollback`);
    // Отменённые блоки больше не разобраны — транзакции в них ждут заново.
    this.actionGate.onFork(block_num);
    // Подготовленные события отрезанных блоков приложениям не издаются.
    await this.appsBus?.dropStagedAfterBlock(block_num);

    // 1. Sequential rollback всех зарегистрированных syncer'ов.
    //    Story 4.4: forkEventId пробрасывается syncer'ам — они кладут его в архив
    //    invalidated_entities для forensic-группировки.
    await this.forkRegistry.runAll(block_num, forkEventId);
    this.logger.debug(`ForkRegistry: rollback завершён для ${this.forkRegistry.size()} syncer(s)`);

    // 2. Очистка consumer_dedup для блоков отрезанной ветки.
    const purged = await this.parserInteractor.deleteDedupAfterBlock(block_num);
    this.logger.debug(`consumer_dedup: удалено ${purged} записей с block_num > ${block_num}`);

    // 3. Фиксация форка для аудита.
    await this.parserInteractor.saveFork({
      chain_id: config.blockchain.id,
      block_num: block_num,
    });
    this.logger.debug(`Форк сохранён в БД на блоке ${block_num}`);

    // Форк — событием в той же теме цепи, после отката ядра: всё, что стоит в
    // потоке после него, относится к новой ветке.
    await this.appsBus?.emit({
      topic: AppsBusTopic.CHAIN,
      eventId: forkEventId ?? `fork:${config.blockchain.id}:${block_num}:${Date.now()}`,
      type: APPS_BUS_FORK_EVENT,
      blockNum: block_num,
      data: { block_num },
    });

    this.logger.log(`Форк обработан на блоке ${block_num}`);
  }
}
