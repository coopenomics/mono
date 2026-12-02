/**
 * Учётные данные приложения каталога, выведенные из секрета узла (01.12.2026).
 *
 * Значения не хранятся: каждое выводится из секрета узла (`SERVER_SECRET`) и
 * имени пакета через HMAC-SHA256. Значение одно и то же после переустановки
 * и перезапуска, у каждого приложения своё, а сам секрет узла приложению не
 * передаётся.
 *
 * Формулы живут в одном месте (02.12.2026, 487-49): оркестратор выдаёт по ним
 * токены и ключ приложению, ядро тем же ключом перешифровывает секреты снятого
 * расширения для приложения-наследника. Разойдись формулы — наследник не
 * расшифровал бы перенесённые ключи.
 *
 *  - исходящий токен — приложение предъявляет посреднику, вызывая чужой порт;
 *  - входящий токен — посредник предъявляет приложению-поставщику;
 *  - ключ секретов — приложение шифрует им свои секретные настройки ({@link AppSecrets}).
 */
import { createHmac } from 'node:crypto';

function derive(secret: string, label: string): Buffer {
  return createHmac('sha256', secret).update(label).digest();
}

/** Токен, которым приложение вызывает порты других приложений и ядра-поставщика. */
export function appOutboundToken(secret: string, packageId: string): string {
  return `apo_${derive(secret, `app-ports:out:${packageId}`).toString('hex')}`;
}

/** Токен, которым посредник входит в приложение-поставщика. */
export function appInboundToken(secret: string, packageId: string): string {
  return `api_${derive(secret, `app-ports:in:${packageId}`).toString('hex')}`;
}

/** Ключ шифрования секретов приложения (`APP_SECRETS_KEY`): 32 байта в base64. */
export function appSecretsKey(secret: string, packageId: string): string {
  return derive(secret, `app-secrets:${packageId}`).toString('base64');
}
