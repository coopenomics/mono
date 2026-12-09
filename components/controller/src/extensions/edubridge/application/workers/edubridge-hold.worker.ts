import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { workerPaceSeconds } from '../../domain/economy/time-scale';
import { StandTicker, platformSettings } from '@coopenomics/extension-kit';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import { EdubridgeTeacherService } from '../services/edubridge-teacher.service';

/**
 * Очередь отложенных заявлений преподавателя. Заявление подписывается вместе с
 * отчётом о занятии и держится, пока идёт гарантийный срок материалов; когда
 * срок истёк, оно уходит в совет само — повторных действий от преподавателя
 * это не требует.
 */
@Injectable()
export class EdubridgeHoldWorker {
  // Черёд — по шагу очереди: в работе раз в десять минут, на стенде — шаг стенда (C28-111).
  private readonly ticker = new StandTicker(workerPaceSeconds);
  private running = false;

  constructor(
    private readonly teachers: EdubridgeTeacherService,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(EdubridgeHoldWorker.name);
  }

  @Cron(CronExpression.EVERY_5_SECONDS)
  async publishDue(): Promise<void> {
    if (this.running || !this.ticker.due()) return;
    const coopname = platformSettings().coopname;
    this.running = true;
    try {
      // Гарантийный срок группы вышел и суммы окончательны — преподавателям заводятся взносы за занятия периода.
      await this.teachers.openGuaranteePacks(coopname);
      const published = await this.teachers.publishDueContributions(coopname);
      if (published > 0) this.logger.info(`[EDU.RID] отправлено в совет заявлений по истечении гарантийного срока: ${published}`);
    } catch (e) {
      this.logger.error(`[EDU.RID] очередь отложенных заявлений: ${(e as Error)?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }
}
