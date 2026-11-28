import { Counter, Gauge, type Registry } from 'prom-client';

/**
 * Помощники метрик prom-client без зависимостей от модулей контроллера:
 * их берут сервисы метрик разных модулей (метрики платформы, входа, запаса
 * членских кошельков), и тянуть ради них логгер и порты цепи незачем.
 */

/**
 * Идемпотентная регистрация метрики: повторный вызов конструктора (юнит-тест,
 * пересборка модуля) переиспользует уже зарегистрированную на реестре метрику
 * вместо throw «metric already registered».
 */
export function ensureGauge(registry: Registry, config: { name: string; help: string; labelNames?: string[] }): Gauge<string> {
  const existing = registry.getSingleMetric(config.name);
  if (existing) return existing as Gauge<string>;
  return new Gauge({ labelNames: [], ...config, registers: [registry] });
}

export function ensureCounter(registry: Registry, config: { name: string; help: string; labelNames?: string[] }): Counter<string> {
  const existing = registry.getSingleMetric(config.name);
  if (existing) return existing as Counter<string>;
  return new Counter({ labelNames: [], ...config, registers: [registry] });
}

/**
 * Число из ответа цепи. Цепь отдаёт величины ресурсов строками, остаток токена —
 * строкой вида `967.0000 AXON`; всё, что числом не стало, идёт в метрику нулём.
 */
export function toNumber(value: unknown): number {
  const parsed = parseFloat(String(value ?? '0'));
  return Number.isFinite(parsed) ? parsed : 0;
}
