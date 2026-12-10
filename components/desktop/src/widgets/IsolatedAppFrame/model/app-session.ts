/**
 * Сессия пайщика у бэкенда приложения каталога (487-46).
 *
 * Запросы к приложению стол выполняет токеном приложения: ядро выдаёт его по
 * токену пайщика (`/v1/apps-catalog/app-session/<scope>/<name>`), в рамку он
 * не передаётся. Токен один на пакет и пайщика: им пользуются рамки страниц
 * и места стола вне рамки — число у пункта меню, вкладка участка, окно
 * поверх стола.
 */
import axios from 'axios';
import { env } from 'src/shared/config';
import { resolveAccessToken } from 'src/shared/api/access-token';
import { t } from 'src/shared/i18n';
import { packageCoords } from './bridge';

/** Запас до истечения токена приложения, мс: с почти истёкшим токеном стол запрос не отправляет. */
const APP_TOKEN_MARGIN_MS = 30_000;

interface AppToken {
  value: string;
  expiresAt: number;
  /** Токен пайщика, по которому выдан токен приложения: сменился вход — токен перевыпускается. */
  member: string;
}

const tokens = new Map<string, AppToken>();

/** Сбросить кэш токенов приложений (после входа, регистрации или смены статуса пайщика). */
export function clearAppSessionTokens(): void {
  tokens.clear();
}

/** Токен пайщика для бэкенда приложения пакета. */
export async function appSessionToken(packageId: string): Promise<string> {
  const coords = packageCoords(packageId);
  const memberToken = await resolveAccessToken();
  if (!coords || !memberToken) throw new Error(t('isolatedApp.error.noSession'));
  const cached = tokens.get(packageId);
  if (cached && cached.member === memberToken && Date.now() + APP_TOKEN_MARGIN_MS < cached.expiresAt) return cached.value;
  try {
    const res = await axios.post<{ token: string; expires_at: string }>(
      `${env.BACKEND_URL}/v1/apps-catalog/app-session/${encodeURIComponent(coords.scope)}/${encodeURIComponent(coords.name)}`,
      {},
      { headers: { Authorization: `Bearer ${memberToken}` } },
    );
    tokens.set(packageId, { value: res.data.token, expiresAt: new Date(res.data.expires_at).getTime(), member: memberToken });
    return res.data.token;
  } catch {
    throw new Error(t('isolatedApp.error.sessionFailed'));
  }
}

/**
 * Значение корневого поля схемы приложения (487-46): число у пункта меню,
 * вовлечённость участка, запрос-проверка окна. Единственный аргумент —
 * участок (`braname`) у запроса вкладки участка. Отказ приложения — ошибка:
 * вызывающий читает её как «числа нет», «участок не вовлечён», «окна нет».
 */
export async function appField<T>(packageId: string, field: string, braname?: string): Promise<T> {
  const token = await appSessionToken(packageId);
  const query = braname === undefined ? `query { ${field} }` : `query ($braname: String!) { ${field}(braname: $braname) }`;
  const res = await axios.post<{ data?: Record<string, unknown> | null; errors?: unknown[] }>(
    `${env.BACKEND_URL}/v1/graphql`,
    { query, variables: braname === undefined ? {} : { braname } },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.data.errors?.length || !res.data.data) throw new Error(t('isolatedApp.error.requestFailed'));
  return res.data.data[field] as T;
}
