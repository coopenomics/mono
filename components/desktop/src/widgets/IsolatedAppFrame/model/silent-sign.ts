/**
 * Подпись документа без окна стола (04.12.2026, 487-46, слово владельца).
 *
 * Приложение с правом рамки `documents.sign` подписывает свои документы без
 * окна: согласие пайщик дал на экране приложения (галочка у оферты, корзина,
 * акт). Решает ядро: право пакета и шаблон, который пакет объявил своим.
 * Документ ядра или другого приложения, сбой запроса, кривое имя пакета —
 * окно «Подпись документа», как раньше.
 */
import axios from 'axios';

/** Адрес вопроса ядру; `null` — имя пакета не `@scope/name`. */
export function silentSignUrl(backendUrl: string, packageId: string, hash: string): string | null {
  const coords = /^@([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(packageId);
  if (!coords) return null;
  const [, scope, name] = coords;
  return `${backendUrl}/v1/apps-catalog/app-document/${encodeURIComponent(hash)}/silent-sign/${scope}/${name}`;
}

/** Ответ ядра «подписать без окна»; любой сбой — окно. */
export async function silentSignAllowed(
  backendUrl: string,
  packageId: string,
  hash: string,
  headers: Record<string, string>,
): Promise<boolean> {
  const url = silentSignUrl(backendUrl, packageId, hash);
  if (!url) return false;
  try {
    return (await axios.get<{ allowed?: unknown }>(url, { headers })).data?.allowed === true;
  } catch {
    return false;
  }
}
