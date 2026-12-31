/**
 * Дата решения совета для строки утверждения в цепи.
 *
 * Фабрика документов пишет `meta.created_at` в ISO 8601 (документы до
 * 28.09.2026 — в виде `ДД.ММ.ГГГГ ЧЧ:ММ`), а контракт ждёт `time_point_sec`
 * без часового пояса (`ГГГГ-ММ-ДДTЧЧ:ММ:СС`).
 * Непонятную дату не выдумываем: возвращаем `null`, вызывающий подставит
 * момент обработки.
 */
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
// i18n-ignore: справочник родительного падежа месяцев для разбора даты решения из текстовых реквизитов, не текст интерфейса
const RU_MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

function isValidDateTime(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0): boolean {
  if (![year, month, day, hours, minutes, seconds].every((value) => Number.isInteger(value))) return false;
  if (!inRange(month, 1, 12)) return false;
  if (!inRange(day, 1, daysInMonth(year, month))) return false;
  if (!inRange(hours, 0, 23)) return false;
  if (!inRange(minutes, 0, 59)) return false;
  if (!inRange(seconds, 0, 59)) return false;
  return true;
}

export function toChainTimePoint(decisionDate: string | undefined | null): string | null {
  if (!decisionDate) return null;

  const ru = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(decisionDate.trim());
  if (ru) {
    const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = ru;
    if (!isValidDateTime(Number(yyyy), Number(mm), Number(dd), Number(hh), Number(mi), Number(ss))) return null;
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`;
  }

  // «10 апреля 2024 г.» — так реквизиты протокола записаны в настройках
  // кооперативов, заведённых до фабрики.
  const long = /^(\d{1,2})\s+(\p{Script=Cyrillic}+)\s+(\d{4})/iu.exec(decisionDate.trim());
  if (long) {
    const month = RU_MONTHS.indexOf(long[2]!.toLowerCase());
    if (month >= 0) {
      const day = Number(long[1]);
      const year = Number(long[3]);
      if (!isValidDateTime(year, month + 1, day)) return null;
      return `${long[3]}-${String(month + 1).padStart(2, '0')}-${long[1]!.padStart(2, '0')}T00:00:00`;
    }
  }

  // ISO-дата с несуществующим днём или месяцем иначе свернулась бы в другую
  // дату (новый Date нормализует 31 февраля), поэтому проверяем части до разбора.
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(decisionDate.trim());
  if (iso) {
    const [, yyyy, mm, dd, hh = '00', mi = '00', ss = '00'] = iso;
    if (!isValidDateTime(Number(yyyy), Number(mm), Number(dd), Number(hh), Number(mi), Number(ss))) return null;
  }

  const parsed = new Date(decisionDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 19);
}

/** Момент «сейчас» в формате контракта. */
export function nowChainTimePoint(): string {
  return new Date().toISOString().slice(0, 19);
}
