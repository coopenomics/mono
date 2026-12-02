/**
 * Учётные данные приложения для портов приложений и секретов (01.12.2026).
 *
 * Оркестратор ничего не хранит: каждое значение выводится из секрета узла
 * (SERVER_SECRET) и имени пакета через HMAC-SHA256. Значение одно и то же
 * после переустановки и перезапуска, у каждого приложения своё, а сам секрет
 * узла приложению не передаётся.
 *
 *  - исходящий токен — приложение предъявляет посреднику, вызывая чужой порт;
 *  - входящий токен — посредник предъявляет приложению-поставщику;
 *  - ключ секретов — приложение шифрует им свои секретные настройки.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

function derive(secret: string, label: string): Buffer {
  return createHmac('sha256', secret).update(label).digest();
}

/** Токен, которым приложение вызывает порты других приложений и ядра-поставщика. */
export function outboundToken(secret: string, packageId: string): string {
  return `apo_${derive(secret, `app-ports:out:${packageId}`).toString('hex')}`;
}

/** Токен, которым посредник входит в приложение-поставщика. */
export function inboundToken(secret: string, packageId: string): string {
  return `api_${derive(secret, `app-ports:in:${packageId}`).toString('hex')}`;
}

/** Ключ шифрования секретных настроек приложения: 32 байта в base64. */
export function secretsKey(secret: string, packageId: string): string {
  return derive(secret, `app-secrets:${packageId}`).toString('base64');
}

/** Сравнение токенов без утечки по времени. */
export function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
