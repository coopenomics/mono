import type { MoneyAmount } from '@coopenomics/intercoop';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';

/** Период полураспада веса клиринга W_clear по умолчанию: 90 суток (7 776 000 с). */
export const DEFAULT_CLEARING_HALF_LIFE_SEC = 90n * 86_400n;

/** Масштаб фиксированной точки для коэффициента `alpha` (4 знака после запятой). */
export const SCORE_ALPHA_SCALE = 10_000n;

/**
 * Таблица точных значений 2^(-k/16) в формате fixed-point Q32 (2^32 = 1.0).
 * Байт-в-байт совпадает с `Intercoop::POW2_NEG_SIXTEENTH_Q32` в
 * `components/contracts/cpp/lib/core/intercoop/decay.hpp`.
 */
const POW2_NEG_SIXTEENTH_Q32: readonly bigint[] = [
  4294967296n, // k=0:  2^(-0/16)
  4112874773n, // k=1:  2^(-1/16)
  3938502376n, // k=2:  2^(-2/16)
  3771522796n, // k=3:  2^(-3/16)
  3611622603n, // k=4:  2^(-4/16)
  3458501653n, // k=5:  2^(-5/16)
  3311872529n, // k=6:  2^(-6/16)
  3171459999n, // k=7:  2^(-7/16)
  3037000500n, // k=8:  2^(-8/16)
  2908241642n, // k=9:  2^(-9/16)
  2784941738n, // k=10: 2^(-10/16)
  2666869345n, // k=11: 2^(-11/16)
  2553802834n, // k=12: 2^(-12/16)
  2445529972n, // k=13: 2^(-13/16)
  2341847524n, // k=14: 2^(-14/16)
  2242560872n, // k=15: 2^(-15/16)
];

/** ln(2) в формате fixed-point Q60 (`floor(ln(2) * 2^60 + 0.5)`). */
const LN2_Q60 = 799144290325165979n;
const ONE_Q60 = 1n << 60n;
const HALF_Q28 = 1n << 27n;
const HALF_Q32 = 1n << 31n;

/**
 * Вычисляет множитель `2^(-f)` в формате Q32 для дробной части периода
 * полураспада `f = fQ32 / 2^32`, `fQ32 ∈ [0, 2^32)`.
 * Повторяет C++ функцию `Intercoop::pow2_neg_frac_q32` на `BigInt` без `float`.
 */
export function pow2NegFracQ32(fQ32: bigint): bigint {
  const k = Number((fQ32 >> 28n) & 0x0fn);
  const rQ32 = fQ32 & 0x0fffffffn;
  const baseQ32 = POW2_NEG_SIXTEENTH_Q32[k];

  if (rQ32 === 0n) {
    return baseQ32;
  }

  const xQ60 = (rQ32 * LN2_Q60) >> 32n;

  const t1 = xQ60;
  const t2 = ((t1 * xQ60) >> 60n) / 2n;
  const t3 = ((t2 * xQ60) >> 60n) / 3n;
  const t4 = ((t3 * xQ60) >> 60n) / 4n;
  const t5 = ((t4 * xQ60) >> 60n) / 5n;
  const t6 = ((t5 * xQ60) >> 60n) / 6n;

  const fineQ60 = ONE_Q60 - t1 + t2 - t3 + t4 - t5 + t6;
  const fineQ32 = (fineQ60 + HALF_Q28) >> 28n;

  return (baseQ32 * fineQ32 + HALF_Q32) >> 32n;
}

/**
 * Детерминированное целочисленное экспоненциальное затухание
 * `V' = floor(value * 2^(-dtSec / halfLifeSec))` в fixed-point Q32.
 *
 * Побитово совпадает с `Intercoop::decay_apply` смарт-контракта `intercoop`
 * (`components/contracts/cpp/lib/core/intercoop/decay.hpp`).
 */
export function decayApply(
  value: bigint,
  dtSec: bigint,
  halfLifeSec: bigint = DEFAULT_CLEARING_HALF_LIFE_SEC,
): bigint {
  if (value <= 0n || dtSec <= 0n || halfLifeSec <= 0n) {
    return value > 0n ? value : 0n;
  }

  const fullPeriods = dtSec / halfLifeSec;
  if (fullPeriods >= 64n) {
    return 0n;
  }

  const remSec = dtSec % halfLifeSec;
  if (remSec === 0n) {
    return value >> fullPeriods;
  }

  const fQ32 = (remSec << 32n) / halfLifeSec;
  const factorQ32 = pow2NegFracQ32(fQ32);
  const scaled = (value * factorQ32) >> 32n;

  return scaled >> fullPeriods;
}

export interface ParsedAssetAmount {
  minor: bigint;
  unit: string;
  precision: number;
}

const ASSET_RE = /^(-?\d+)(?:\.(\d+))?\s+([A-Z0-9]{1,12})$/;
const DECIMAL_RE = /^(-?\d+)(?:\.(\d+))?$/;

/** Преобразует десятичную строку в минорные единицы `BigInt` с точностью `precision` (без float). */
export function parseDecimalToMinorUnits(rawDecimal: string, precision: number): bigint {
  const trimmed = rawDecimal.trim();
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) return 0n;

  const isNegative = match[1].startsWith('-');
  const intPartStr = isNegative ? match[1].slice(1) : match[1];
  const fracPartRaw = match[2] ?? '';
  const fracPartStr =
    precision <= 0
      ? ''
      : fracPartRaw.length >= precision
        ? fracPartRaw.slice(0, precision)
        : fracPartRaw.padEnd(precision, '0');

  const combined = BigInt(`${intPartStr}${fracPartStr}`);
  return isNegative ? -combined : combined;
}

/** Разбирает строку `eosio::asset` (например `"1500.0000 RUB"`) в `{ minor, unit, precision }` без float. */
export function parseAssetToMinorUnits(rawAsset: string | null | undefined): ParsedAssetAmount {
  if (!rawAsset) {
    return { minor: 0n, unit: '', precision: 4 };
  }
  const match = ASSET_RE.exec(rawAsset.trim());
  if (!match) {
    return { minor: 0n, unit: '', precision: 4 };
  }
  const fracPart = match[2] ?? '';
  const precision = fracPart.length;
  const numberStr = fracPart.length > 0 ? `${match[1]}.${fracPart}` : match[1];
  return {
    minor: parseDecimalToMinorUnits(numberStr, precision),
    unit: match[3].toUpperCase(),
    precision,
  };
}

/** Форматирует минорные единицы `BigInt` в десятичную строку фиксированной точности `precision` без float. */
export function formatMinorUnitsToDecimal(minor: bigint, precision: number): string {
  const safePrecision = Math.max(0, Math.trunc(precision));
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  if (safePrecision === 0) {
    return `${negative ? '-' : ''}${abs.toString()}`;
  }
  const digits = abs.toString().padStart(safePrecision + 1, '0');
  const intPart = digits.slice(0, digits.length - safePrecision);
  const fracPart = digits.slice(digits.length - safePrecision);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

/** Преобразует `MoneyAmount { amount, unit }` в строку `eosio::asset` с заданной точностью (без float). */
export function formatMoneyAmountToAsset(amount: MoneyAmount, precision: number): string {
  const minor = parseDecimalToMinorUnits(amount.amount, precision);
  const decimal = formatMinorUnitsToDecimal(minor, precision);
  return `${decimal} ${amount.unit.trim().toUpperCase()}`;
}

/** Разбирает строку `eosio::asset` (например `"1500.0000 RUB"`) в `{ amount, unit }`. */
export function assetStringToMoneyAmount(rawAsset: string | null | undefined, fallbackUnit = 'RUB'): MoneyAmount {
  const parsed = parseAssetToMinorUnits(rawAsset);
  const unit = parsed.unit || fallbackUnit.toUpperCase();
  return {
    amount: formatMinorUnitsToDecimal(parsed.minor, parsed.precision),
    unit,
  };
}

export interface EdgeScoreInput {
  link: Pick<
    IntercoopLinkDomainEntity,
    'decayed_clearing_vol' | 'decay_updated_at' | 'inbound_balance' | 'outbound_balance'
  >;
  amount?: MoneyAmount;
  alpha: number;
  halfLifeSec: bigint;
  nowMs?: number;
}

export interface EdgeScoreResult {
  /** Актуальный затухший вес клиринга `W_clear(e, t)` в минорных единицах ребра. */
  w_clear: bigint;
  /** Мгновенное гашение открытого сальдо `Δ_net(e, A) = min(max(0, inbound - outbound), A)`. */
  delta_net: bigint;
  /** Итоговый балл `Score(e, A) = W_clear(e, t) + α * Δ_net(e, A)` в минорных единицах (округлённый вниз). */
  score: bigint;
  /** Точный масштабированный балл `Score * SCORE_ALPHA_SCALE` для детерминированного сравнения при дробном `α`. */
  score_scaled: bigint;
}

export function parseTimestampMs(raw: string | Date | null | undefined): number | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Формат цепи Antelope часто без суффикса `Z`: трактуем строго как UTC.
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) ? trimmed : `${trimmed}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function parseNonNegativeBigInt(raw: string | number | bigint | null | undefined): bigint {
  if (typeof raw === 'bigint') return raw > 0n ? raw : 0n;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? BigInt(Math.trunc(raw)) : 0n;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    return BigInt(raw.trim());
  }
  return 0n;
}

function computeDeltaNetMinor(
  inbound: ParsedAssetAmount,
  outbound: ParsedAssetAmount,
  amount?: MoneyAmount,
): bigint {
  if (!amount) return 0n;
  const edgeUnit = inbound.unit || outbound.unit;
  if (edgeUnit && amount.unit.toUpperCase() !== edgeUnit) return 0n;

  const edgePrecision = inbound.unit ? inbound.precision : outbound.precision;
  const amountMinor = parseDecimalToMinorUnits(amount.amount, edgePrecision);
  if (amountMinor <= 0n) return 0n;

  const netReceivable = inbound.minor - outbound.minor;
  if (netReceivable <= 0n) return 0n;
  return netReceivable < amountMinor ? netReceivable : amountMinor;
}

/**
 * Вычисляет балл прямого исходящего ребра `e` для операции на сумму `A` (FR19):
 *   `Score(e, A) = W_clear(e, t) + α · Δ_net(e, A)`
 * где:
 *   - `W_clear(e, t) = decayApply(decayed_clearing_vol, now - decay_updated_at, T_1/2)`
 *   - `Δ_net(e, A) = min(max(0, inbound_balance - outbound_balance), A)`
 */
export function computeEdgeScore(input: EdgeScoreInput): EdgeScoreResult {
  const nowMs = input.nowMs ?? Date.now();
  const rawVol = parseNonNegativeBigInt(input.link.decayed_clearing_vol);
  const updatedMs = parseTimestampMs(input.link.decay_updated_at);
  const dtSec = updatedMs !== null && nowMs > updatedMs ? BigInt(Math.floor((nowMs - updatedMs) / 1000)) : 0n;

  const wClear = decayApply(rawVol, dtSec, input.halfLifeSec);
  const inbound = parseAssetToMinorUnits(input.link.inbound_balance);
  const outbound = parseAssetToMinorUnits(input.link.outbound_balance);
  const deltaNet = computeDeltaNetMinor(inbound, outbound, input.amount);

  const clampedAlpha = Number.isFinite(input.alpha) && input.alpha > 0 ? input.alpha : 0;
  const alphaScaled = BigInt(Math.round(clampedAlpha * Number(SCORE_ALPHA_SCALE)));
  const scoreScaled = wClear * SCORE_ALPHA_SCALE + alphaScaled * deltaNet;
  const score = scoreScaled / SCORE_ALPHA_SCALE;

  return {
    w_clear: wClear,
    delta_net: deltaNet,
    score,
    score_scaled: scoreScaled,
  };
}

export interface EdgeBalanceMeta {
  limitParsed: ParsedAssetAmount;
  outboundParsed: ParsedAssetAmount;
  inboundParsed: ParsedAssetAmount;
  edgeUnit: string;
  precision: number;
}

/** Извлекает валюту, точность и минорные остатки из проекции ребра `intercoop_links`. */
export function extractEdgeBalanceMeta(
  link: Pick<IntercoopLinkDomainEntity, 'open_balance_limit' | 'outbound_balance' | 'inbound_balance'>,
  fallbackUnit: string,
  defaultPrecision = 4,
): EdgeBalanceMeta {
  const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
  const outboundParsed = parseAssetToMinorUnits(link.outbound_balance);
  const inboundParsed = parseAssetToMinorUnits(link.inbound_balance);
  const edgeUnit =
    limitParsed.unit || outboundParsed.unit || inboundParsed.unit || fallbackUnit.toUpperCase();
  const precision = limitParsed.unit
    ? limitParsed.precision
    : outboundParsed.unit
      ? outboundParsed.precision
      : inboundParsed.unit
        ? inboundParsed.precision
        : defaultPrecision;
  return { limitParsed, outboundParsed, inboundParsed, edgeUnit, precision };
}

/** Вычисляет модуль нетто-сальдо `|outbound - inbound|` в минорных единицах. */
export function computeNetBalanceAbs(outboundMinor: bigint, inboundMinor: bigint): bigint {
  return outboundMinor >= inboundMinor
    ? outboundMinor - inboundMinor
    : inboundMinor - outboundMinor;
}
