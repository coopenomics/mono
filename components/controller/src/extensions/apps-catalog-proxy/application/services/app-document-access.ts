import { councilRolesOf } from '@coopenomics/extension-kit';

/** Глубина обхода метаданных документа: вложенные участники (стороны, подписанты) лежат неглубоко. */
const META_DEPTH = 4;

/** Имя пайщика встречается значением в метаданных документа — он в документе назван. */
function namedIn(value: unknown, username: string, depth: number): boolean {
  if (value === username) return true;
  if (depth <= 0 || value === null || typeof value !== 'object') return false;
  const items = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  return items.some((item) => namedIn(item, username, depth - 1));
}

/**
 * Кому стол отдаёт документ приложения по хэшу (07.12.2026, находка Я5 аудита
 * каталога). Прежде документ получал любой вошедший пайщик, знающий хэш.
 * Теперь — тот, кто в документе назван (пайщик, для которого документ
 * собран, сторона, адресат, подписант), и совет: члены совета и председатель
 * рассматривают документы кооператива по должности.
 */
export function mayReadAppDocument(caller: { username?: unknown; role?: unknown } | undefined, meta: unknown): boolean {
  if (councilRolesOf(caller?.role === undefined || caller?.role === null ? undefined : String(caller.role)).length > 0) return true;
  const username = caller?.username;
  if (typeof username !== 'string' || username.length === 0) return false;
  return namedIn(meta, username, META_DEPTH);
}

/**
 * Кооперативный участок, названный в метаданных документа (например, заявление
 * на гарантийный возврат): его председатель и доверенные лица имеют право
 * читать и со-подписывать документ у стойки участка.
 */
export function documentBranchOf(meta: unknown): { coopname: string; braname: string } | null {
  if (!meta || typeof meta !== 'object') return null;
  const record = meta as Record<string, unknown>;
  const coopname = typeof record.coopname === 'string' && record.coopname.length > 0 ? record.coopname : null;
  const braname = typeof record.braname === 'string' && record.braname.length > 0 ? record.braname : null;
  return coopname && braname ? { coopname, braname } : null;
}
