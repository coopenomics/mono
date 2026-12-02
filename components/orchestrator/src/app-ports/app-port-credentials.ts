/**
 * Учётные данные приложения для портов приложений и секретов (01.12.2026).
 *
 * Формулы вывода из секрета узла живут в `@coopenomics/extension-sdk/secrets`
 * (487-49): тем же ключом ядро перешифровывает секреты снятого расширения для
 * приложения-наследника. Здесь — имена, под которыми их знает оркестратор, и
 * сравнение токенов.
 */
import { timingSafeEqual } from 'node:crypto';
import { appInboundToken, appOutboundToken, appSecretsKey } from '@coopenomics/extension-sdk/secrets';

/** Токен, которым приложение вызывает порты других приложений и ядра-поставщика. */
export const outboundToken = appOutboundToken;

/** Токен, которым посредник входит в приложение-поставщика. */
export const inboundToken = appInboundToken;

/** Ключ шифрования секретных настроек приложения: 32 байта в base64. */
export const secretsKey = appSecretsKey;

/** Сравнение токенов без утечки по времени. */
export function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
