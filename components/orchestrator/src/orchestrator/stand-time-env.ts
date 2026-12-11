/**
 * Шкала времени стенда для контейнеров приложений каталога (05.12.2026).
 *
 * Сутки, месяц и шаг фоновых обходов стенда (`STAND_DAY_SECONDS`,
 * `STAND_MONTH_SECONDS`, `STAND_WORKER_PACE_SECONDS`) приложение читает тем же
 * extension-kit, что и ядро. Пока оркестратор шкалу не передавал, ядро стенда
 * жило в сжатом времени, а приложение — в настоящем: итог месяца участка и
 * выплаты поставщикам «Стола заказов» на сжатой шкале не наступали.
 *
 * Узел с `NODE_ENV=production` шкалу не передаёт: в тестовой и основной сети
 * время настоящее, extension-kit там шкалу и не читает.
 */
export const STAND_TIME_ENV = [
  'STAND_DAY_SECONDS',
  'STAND_MONTH_SECONDS',
  'STAND_WORKER_PACE_SECONDS',
  'EDUBRIDGE_GUARANTEE_DAY_SECONDS',
  'EDUBRIDGE_MONTH_SECONDS',
  'EDUBRIDGE_WORKER_PACE_SECONDS',
] as const;

export function standTimeEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  if (source.NODE_ENV === 'production') return {};
  const env: Record<string, string> = {};
  for (const name of STAND_TIME_ENV) {
    const value = source[name]?.trim();
    if (value) env[name] = value;
  }
  return env;
}
