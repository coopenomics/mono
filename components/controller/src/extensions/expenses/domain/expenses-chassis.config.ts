import { VAT_EXEMPT_NOTE } from '@coopenomics/innercoop';
import { bankSafeText } from '@coopenomics/extension-kit';
import { t } from '../i18n';
/**
 * Параметры шасси расходов.
 *
 * `fundNameDative` — фонд, по которому совет согласует списание затрат
 * (строка в служебной записке 2010: «списание затрат по …»). Хранится
 * в дательном падеже, т.к. подставляется после предлога «по». Дефолт —
 * фонд хозяйственной деятельности; другой фонд (развития кооперации,
 * материальной помощи и т.п.) задаётся через env EXPENSES_FUND_NAME.
 */
export const EXPENSES_CHASSIS_CONFIG = {
  fundNameDative: process.env.EXPENSES_FUND_NAME ?? t('expenses.chassisConfig.fundNameDative'),
  /**
   * Назначение платежа для выплат пайщику (SELF/MEMBER) — всегда одно и то же,
   * подставляется автоматически: в платёжке кассира неизменно «аванс под отчёт»,
   * а на что он — видно из описания позиции. Для организации/ИП назначение
   * вводится при создании расхода.
   */
  advancePaymentPurpose: t('expenses.chassisConfig.advancePaymentPurpose'),
};

/**
 * Назначение платежа аванса под отчёт для кассира: «Аванс под отчёт №… НДС не
 * облагается.». Номер — первые 8 знаков хэша позиции: он же хэш платежа в
 * реестре, по нему кассир и пайщик находят платёж. Формат — как у взносов и
 * возвратов ядра; налоговая оговорка — общая константа innercoop.
 */
export function advancePaymentMemo(itemHash: string): string {
  // Назначение передаётся в банк: «под отчёт» с «ё» банк не принимает.
  return bankSafeText(
    t('expenses.chassisConfig.advancePaymentMemo', {
      hashPrefix: itemHash.toLowerCase().slice(0, 8),
      vatExemptNote: VAT_EXEMPT_NOTE,
    })
  );
}

/**
 * Назначение платежа возврата неиспользованных средств аванса под отчёт:
 * ссылается на тот же номер аванса №<itemHash[0..8]>, что и при выдаче,
 * чтобы пайщик и кассир (и автосверка выписок) однозначно связывали возврат с авансом.
 */
export function advanceReturnMemo(itemHash: string): string {
  return bankSafeText(
    t('expenses.chassisConfig.advanceReturnMemo', {
      hashPrefix: itemHash.toLowerCase().slice(0, 8),
      vatExemptNote: VAT_EXEMPT_NOTE,
    })
  );
}

/**
 * Назначение платежа доплаты при перерасходе аванса под отчёт:
 * ссылается на номер исходного аванса №<itemHash[0..8]>.
 */
export function advanceOverspendMemo(itemHash: string): string {
  return bankSafeText(
    t('expenses.chassisConfig.advanceOverspendMemo', {
      hashPrefix: itemHash.toLowerCase().slice(0, 8),
      vatExemptNote: VAT_EXEMPT_NOTE,
    })
  );
}
