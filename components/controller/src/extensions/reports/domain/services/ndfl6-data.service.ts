import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  INDIVIDUAL_PORT,
  LEDGER2_HISTORY_PORT,
  type IIndividualPort,
  type ILedger2HistoryPort,
  type InnerIndividual,
  type InnerLedger2Operation,
} from '@coopenomics/innercoop';
import { uvNdflPeriodOf } from '../enums/report-type.enum';
import { getNdflParams, toTaxDateParts } from './ndfl-reference';
import {
  type Ndfl6CertificateShape,
  type Ndfl6MonthlyIncomeShape,
  type Ndfl6TaxShape,
} from '../edits-shapes/ndfl6-edits.shape';

/**
 * Считает 6-НДФЛ по данным ledger2. Единственный источник дохода, с которого
 * кооператив удерживает налог, — материальная помощь доверенному лицу
 * кооперативного участка (процесс `p.brn.aid`), поэтому обе нужные операции
 * лежат в одном месте:
 *
 *   `o.brn.aid`    — выплата на руки (BURN `w.fnd.mutual`, Дт 86 / Кт 51);
 *   `o.brn.aidtax` — удержанный налог (TRANSFER `w.brn.aidreq` → `w.sov.ndfl`, Дт 86 / Кт 68).
 *
 * Помощь из средств инициаторов участка (задача 99D-28) — тот же доход
 * получателя другими операциями: `o.mkt.iaid` — выплата на руки (Дт 26 /
 * Кт 51), `o.mkt.iaidtx` — удержанный налог (Дт 26 / Кт 68). Получатель — в
 * поле пайщика операции, как у `o.brn.aid`.
 *
 * Обе проводятся одной транзакцией при подтверждении кассиром и несут общий
 * `processHash` (хэш заявления), поэтому доход до удержания восстанавливается
 * их сложением — делить налог на ставку не нужно, и копейка не теряется даже
 * там, где округление до полного рубля сместило налог.
 *
 * Перечисление в бюджет (`o.sov.taxpay`) в расчёт
 * не входит: 6-НДФЛ показывает исчисленное и удержанное, а не то, дошли ли
 * деньги до бюджета.
 */

/** Код статуса: 1 — налогоплательщик является налоговым резидентом РФ. */
const TAXPAYER_STATUS_RESIDENT = '1';
/** Код страны по ОКСМ: 643 — Российская Федерация. */
const CITIZENSHIP_RUSSIA = '643';
/** Код вида документа: 21 — паспорт гражданина Российской Федерации. */
const DOCUMENT_TYPE_PASSPORT_RF = '21';

const AID_OPERATION = 'o.brn.aid';
const AID_TAX_OPERATION = 'o.brn.aidtax';
const INVEST_AID_OPERATION = 'o.mkt.iaid';
const INVEST_AID_TAX_OPERATION = 'o.mkt.iaidtx';
/** Выплата на руки — с фонда социально-экономического взаимодействия и социального обеспечения или из средств инициаторов. */
const AID_OPERATIONS = new Set([AID_OPERATION, INVEST_AID_OPERATION]);
/** Удержанный налог — по тем же двум путям. */
const AID_TAX_OPERATIONS = new Set([AID_TAX_OPERATION, INVEST_AID_TAX_OPERATION]);

/** Одна выплата: доход получателя и удержанный из него налог. */
interface AidPayout {
  username: string;
  /** Доход до удержания, в копейках. */
  grossMinor: number;
  /** Удержанный налог, целые рубли. */
  taxRub: number;
  /** Месяц выплаты по московскому времени, 1..12. */
  month: number;
  /** День месяца по московскому времени, 1..31. */
  day: number;
}

/** Суммарные операции выплаты и удержания по одному `processHash`. */
interface GroupedAidOperations {
  username: string;
  netRub: number;
  taxRub: number;
  createdAt: Date;
  hasNet: boolean;
  firstNetOp: InnerLedger2Operation | null;
}

@Injectable()
export class Ndfl6DataService {
  private readonly logger = new Logger(Ndfl6DataService.name);

  constructor(
    @Inject(LEDGER2_HISTORY_PORT) private readonly ledger2Service: ILedger2HistoryPort,
    @Inject(INDIVIDUAL_PORT)
    private readonly individualRepo: IIndividualPort,
  ) {}

  /**
   * Собрать разделы 1 и 2 отчёта за период «с начала года по конец квартала».
   *
   * @param quarter отчётный квартал 1..4 — определяет и границу нарастающего
   *   итога, и то, какие три месяца попадут в разбивку по срокам.
   */
  async buildTaxSection(coopname: string, year: number, quarter: number): Promise<Ndfl6TaxShape> {
    const payouts = await this.collectPayouts(coopname, year, quarter);
    return this.aggregate(payouts, quarter);
  }

  /**
   * Налог, удержанный за один расчётный период месяца, — сумма для
   * уведомления об исчисленных суммах.
   *
   * Уведомление по НДФЛ подаётся дважды в месяц, и границей служит 22-е число:
   * удержанное с 1 по 22 перечисляется до 28 числа того же месяца, удержанное
   * с 23 по последнее — до 5 числа следующего. Ровно та же граница делит
   * шесть сроков в разделе 1 формы 6-НДФЛ, поэтому суммы двух документов
   * сходятся по построению.
   *
   * @param secondHalf false — период с 1 по 22 число, true — с 23 по последнее.
   */
  async buildNotificationAmount(
    coopname: string,
    year: number,
    month: number,
    secondHalf: boolean,
  ): Promise<number> {
    const amounts = await this.buildNotificationAmounts(coopname, year);
    return amounts.get(uvNdflPeriodOf(month, secondHalf)) ?? 0;
  }

  /**
   * Удержанный налог по всем расчётным периодам года: ключ — сквозной номер
   * периода 1..24, значение — сумма в рублях. Периодов без удержаний в карте
   * нет: за них уведомление не подаётся.
   *
   * Календарю отчётности нужны сразу все периоды, поэтому считаем их одним
   * проходом — двадцать четыре отдельных запроса к истории ledger2 ради
   * одной строки каждый были бы расточительством.
   */
  async buildNotificationAmounts(coopname: string, year: number): Promise<Map<number, number>> {
    const payouts = await this.collectPayouts(coopname, year, 4);
    const byPeriod = new Map<number, number>();
    for (const p of payouts) {
      if (p.taxRub === 0) continue;
      const period = uvNdflPeriodOf(p.month, p.day > 22);
      byPeriod.set(period, (byPeriod.get(period) ?? 0) + p.taxRub);
    }
    return byPeriod;
  }

  /**
   * Собрать справки о доходах за год — приложение № 1. Одна справка на
   * получателя, с помесячной разбивкой дохода.
   *
   * Персональные данные берутся из профиля пайщика. Паспорт формально
   * необязателен, но у получателей матпомощи он есть по построению: его
   * собирают, когда доверенное лицо участка подписывает договор материальной
   * ответственности, а получить матпомощь может только доверенное лицо.
   * Если паспорта всё же нет, справка выпускается с пустым документом —
   * бухгалтер увидит это в форме и дозаполнит, а не получит молча битый XML.
   */
  async buildCertificates(coopname: string, year: number): Promise<Ndfl6CertificateShape[]> {
    const payouts = await this.collectPayouts(coopname, year, 4);
    if (payouts.length === 0) return [];

    const byUsername = new Map<string, AidPayout[]>();
    for (const p of payouts) {
      const list = byUsername.get(p.username);
      if (list) list.push(p);
      else byUsername.set(p.username, [p]);
    }

    const certificates: Ndfl6CertificateShape[] = [];
    let number = 1;
    // Порядок справок — по имени аккаунта: номера справок должны быть
    // устойчивы между пересборками отчёта, иначе корректировка сошлётся
    // не на ту справку.
    for (const username of [...byUsername.keys()].sort()) {
      const list = byUsername.get(username) ?? [];
      const individual = await this.findIndividual(username);
      certificates.push(this.buildCertificate(username, number, list, individual, year));
      number += 1;
    }
    return certificates;
  }

  /**
   * Выплаты за период с 1 января по конец указанного квартала.
   *
   * Одно заявление на материальную помощь при составном финансировании (задача
   * 99D-46) создаёт две пары проводок с общим `processHash` (`o.brn.aid` +
   * `o.brn.aidtax` со счёта 86 и `o.mkt.iaid` + `o.mkt.iaidtx` со счёта 26).
   * Поэтому операции с общим `processHash` сводятся в одну выплату `AidPayout`:
   * иначе налог по заявлению учтётся в 6-НДФЛ дважды.
   */
  private async collectPayouts(
    coopname: string,
    year: number,
    quarter: number,
  ): Promise<AidPayout[]> {
    const operations = await this.fetchOperations(coopname, year);
    const lastMonth = quarter * 3;
    const { byHash, unhashed } = this.groupPayoutOperations(operations);

    const payouts: AidPayout[] = [];
    for (const group of byHash.values()) {
      const payout = this.toGroupedPayout(group, year, lastMonth);
      if (payout) payouts.push(payout);
    }
    for (const op of unhashed) {
      const payout = this.toUnhashedPayout(op, year, lastMonth);
      if (payout) payouts.push(payout);
    }
    return payouts;
  }

  /** Сгруппировать операции выплат и налогов по хэшу заявления. */
  private groupPayoutOperations(operations: InnerLedger2Operation[]): {
    byHash: Map<string, GroupedAidOperations>;
    unhashed: InnerLedger2Operation[];
  } {
    const byHash = new Map<string, GroupedAidOperations>();
    const unhashed: InnerLedger2Operation[] = [];
    for (const op of operations) {
      const kind = this.classifyAidOperation(op.operationCode);
      if (!kind) continue;
      if (!op.processHash) {
        if (kind === 'net') unhashed.push(op);
        continue;
      }
      this.appendToHashGroup(byHash, op, kind);
    }
    return { byHash, unhashed };
  }

  private classifyAidOperation(code: string | null | undefined): 'net' | 'tax' | null {
    if (!code) return null;
    if (AID_OPERATIONS.has(code)) return 'net';
    if (AID_TAX_OPERATIONS.has(code)) return 'tax';
    return null;
  }

  private appendToHashGroup(
    byHash: Map<string, GroupedAidOperations>,
    op: InnerLedger2Operation,
    kind: 'net' | 'tax',
  ): void {
    const key = op.processHash!.toLowerCase();
    const group = byHash.get(key) ?? this.createHashGroup(byHash, key, op);
    const amount = this.parseAmount(op.quantity);
    if (kind === 'net') {
      this.applyNetOperation(group, op, amount);
      return;
    }
    if (!group.username && op.username) group.username = op.username;
    group.taxRub += amount;
  }

  private createHashGroup(
    byHash: Map<string, GroupedAidOperations>,
    key: string,
    op: InnerLedger2Operation,
  ): GroupedAidOperations {
    const group: GroupedAidOperations = {
      username: op.username ?? '',
      netRub: 0,
      taxRub: 0,
      createdAt: op.createdAt,
      hasNet: false,
      firstNetOp: null,
    };
    byHash.set(key, group);
    return group;
  }

  private applyNetOperation(
    group: GroupedAidOperations,
    op: InnerLedger2Operation,
    amount: number,
  ): void {
    if (!group.hasNet) {
      group.createdAt = op.createdAt;
      group.firstNetOp = op;
      if (op.username) group.username = op.username;
    }
    group.netRub += amount;
    group.hasNet = true;
  }

  private toGroupedPayout(
    group: GroupedAidOperations,
    year: number,
    lastMonth: number,
  ): AidPayout | null {
    if (!group.hasNet) return null;
    if (!group.username) {
      if (group.firstNetOp) this.warnMissingRecipient(group.firstNetOp);
      return null;
    }
    const parts = toTaxDateParts(group.createdAt);
    if (parts.year !== year || parts.month > lastMonth) return null;
    return {
      username: group.username,
      grossMinor: this.toMinor(group.netRub) + this.toMinor(group.taxRub),
      taxRub: Math.round(group.taxRub),
      month: parts.month,
      day: parts.day,
    };
  }

  private toUnhashedPayout(
    op: InnerLedger2Operation,
    year: number,
    lastMonth: number,
  ): AidPayout | null {
    if (!op.username) {
      this.warnMissingRecipient(op);
      return null;
    }
    const parts = toTaxDateParts(op.createdAt);
    if (parts.year !== year || parts.month > lastMonth) return null;
    return {
      username: op.username,
      grossMinor: this.toMinor(this.parseAmount(op.quantity)),
      taxRub: 0,
      month: parts.month,
      day: parts.day,
    };
  }

  private warnMissingRecipient(op: InnerLedger2Operation): void {
    this.logger.warn(
      `Операция ${op.operationCode} (${op.globalSequence}) без получателя — пропущена в 6-НДФЛ`,
    );
  }

  /** Все операции матпомощи за год — постранично, лимит выдачи 500. */
  private async fetchOperations(coopname: string, year: number): Promise<InnerLedger2Operation[]> {
    // Границы берём с запасом в сутки с обеих сторон: запрос идёт по UTC, а
    // отбор — по московским датам, и выплата 1 января 00:30 MSK лежит в UTC
    // ещё в прошлом году. Лишнее отсекает фильтр по `toTaxDateParts`.
    const dateFrom = new Date(Date.UTC(year - 1, 11, 31, 0, 0, 0));
    const dateTo = new Date(Date.UTC(year + 1, 0, 2, 0, 0, 0));

    const items: InnerLedger2Operation[] = [];
    const limit = 500;
    let page = 1;
    for (;;) {
      const response = await this.ledger2Service.getHistory({
        coopname,
        actionNames: ['apply'],
        operationCodes: [...AID_OPERATIONS, ...AID_TAX_OPERATIONS],
        dateFrom,
        dateTo,
        page,
        limit,
        sortOrder: 'ASC',
      });
      items.push(...response.items);
      if (page >= response.totalPages || response.items.length === 0) break;
      page += 1;
    }
    return items;
  }

  private aggregate(payouts: AidPayout[], quarter: number): Ndfl6TaxShape {
    const firstMonthOfQuarter = (quarter - 1) * 3 + 1;
    const byTerm: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

    let incomeMinor = 0;
    let taxTotal = 0;
    const people = new Set<string>();

    for (const p of payouts) {
      incomeMinor += p.grossMinor;
      taxTotal += p.taxRub;
      people.add(p.username);

      // Шесть сроков — только последний квартал отчётного периода: на бланке
      // строки 021–026 и 161–166 идут под «в том числе». Нарастающий итог с
      // начала года остаётся в строках 020 и 160.
      const monthInQuarter = p.month - firstMonthOfQuarter;
      if (monthInQuarter < 0 || monthInQuarter > 2) continue;
      const termIndex = monthInQuarter * 2 + (p.day <= 22 ? 0 : 1);
      byTerm[termIndex] += p.taxRub;
    }

    const incomeTotal = this.fromMinor(incomeMinor);
    return {
      peopleCount: people.size,
      incomeTotal,
      // Вычеты не применяются: получатель матпомощи не работник кооператива,
      // освобождение первых 4 000 ₽ по п. 28 ст. 217 НК к нему не относится.
      deductionsTotal: 0,
      taxBase: incomeTotal,
      taxCalculated: taxTotal,
      // Налог удерживается в момент выплаты, поэтому исчисленный и удержанный
      // всегда совпадают: неудержанного остатка у кооператива не возникает.
      withheldTotal: taxTotal,
      byTerm,
    };
  }

  private buildCertificate(
    username: string,
    number: number,
    payouts: AidPayout[],
    individual: InnerIndividual | null,
    year: number,
  ): Ndfl6CertificateShape {
    const monthlyMinor = new Map<number, number>();
    let incomeMinor = 0;
    let taxTotal = 0;
    for (const p of payouts) {
      incomeMinor += p.grossMinor;
      taxTotal += p.taxRub;
      monthlyMinor.set(p.month, (monthlyMinor.get(p.month) ?? 0) + p.grossMinor);
    }

    // Код вида дохода берётся на отчётный год: справка за прошлый год должна
    // пересобраться такой же, какой её сдавали.
    const incomeCode = getNdflParams(year).aidIncomeCode;
    const monthlyIncome: Ndfl6MonthlyIncomeShape[] = [...monthlyMinor.keys()]
      .sort((a, b) => a - b)
      .map((month) => ({
        month,
        incomeCode,
        amount: this.fromMinor(monthlyMinor.get(month) ?? 0),
      }));

    const incomeTotal = this.fromMinor(incomeMinor);
    return {
      username,
      number,
      // «00» — первичная справка. Корректирующую бухгалтер выставляет руками.
      correctionNumber: '00',
      lastName: individual?.last_name ?? '',
      firstName: individual?.first_name ?? '',
      middleName: individual?.middle_name || null,
      birthDate: this.formatBirthDate(individual?.birthdate),
      taxpayerStatus: TAXPAYER_STATUS_RESIDENT,
      citizenshipCode: CITIZENSHIP_RUSSIA,
      documentTypeCode: DOCUMENT_TYPE_PASSPORT_RF,
      documentSerialNumber: this.formatPassport(individual),
      incomeTotal,
      taxBase: incomeTotal,
      taxCalculated: taxTotal,
      taxWithheld: taxTotal,
      monthlyIncome,
    };
  }

  private async findIndividual(username: string): Promise<InnerIndividual | null> {
    try {
      return await this.individualRepo.findByUsername(username);
    } catch (e) {
      // Профиль может не найтись, если пайщик заведён вне обычного потока.
      // Отчёт не роняем: справка выйдет с пустыми полями, бухгалтер увидит
      // пробел в форме до отправки в ФНС.
      this.logger.warn(
        `Не найдены персональные данные получателя ${username} для справки 6-НДФЛ: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return null;
    }
  }

  /**
   * Серия и номер паспорта одной строкой — схема их не разделяет. Оба поля
   * хранятся числами, поэтому ведущие нули приходится восстанавливать:
   * серия «0405» лежит в базе как 405 и без дополнения превратилась бы в
   * несуществующий документ.
   */
  private formatPassport(individual: InnerIndividual | null): string {
    const passport = individual?.passport;
    if (!passport) return '';
    const series = String(passport.series ?? '').padStart(4, '0');
    const number = String(passport.number ?? '').padStart(6, '0');
    return `${series} ${number}`;
  }

  /** Дата рождения хранится как `ГГГГ/ММ/ДД`, а ФНС ждёт `ДД.ММ.ГГГГ`. */
  private formatBirthDate(birthdate: string | undefined): string {
    if (!birthdate) return '';
    const match = birthdate.match(/^(\d{4})[/-](\d{2})[/-](\d{2})/);
    if (!match) return '';
    return `${match[3]}.${match[2]}.${match[1]}`;
  }

  /** Asset вида «10000.0000 RUB» → 10000. */
  private parseAmount(quantity: string | null | undefined): number {
    if (!quantity) return 0;
    const match = quantity.match(/(-?\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : 0;
  }

  private toMinor(rub: number): number {
    return Math.round(rub * 100);
  }

  private fromMinor(minor: number): number {
    return minor / 100;
  }
}
