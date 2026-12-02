/**
 * Секретные настройки приложения (01.12.2026): ключи внешних сервисов
 * (DaData, банк, платёжный шлюз) приложение хранит в своей базе только
 * шифротекстом.
 *
 * Ключ шифрования (`APP_SECRETS_KEY`, 32 байта в base64) выдаёт оркестратор
 * при установке: он выведен из секрета узла и имени пакета, у каждого
 * приложения свой и не меняется после переустановки. Шифр — AES-256-GCM:
 * подмена шифротекста в базе обнаруживается при расшифровке.
 *
 * Страница настроек значение секрета обратно не показывает — только
 * `mask()`: «задан, оканчивается на …1234».
 *
 * ```ts
 * const secrets = new AppSecrets(cfg.appSecretsKey);
 * row.api_key = secrets.seal(input.apiKey);   // в базу
 * const apiKey = secrets.open(row.api_key);   // для вызова сервиса
 * ```
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Метка формата шифротекста: при смене шифра старые значения читаются по метке. */
const FORMAT = 'v1';

export class AppSecretsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppSecretsError';
  }
}

export class AppSecrets {
  private readonly key: Buffer;

  constructor(keyBase64: string | undefined) {
    if (!keyBase64) throw new AppSecretsError('ключ секретов приложения не задан (APP_SECRETS_KEY): узел не выдал его при установке');
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32) throw new AppSecretsError('ключ секретов приложения должен быть 32 байта');
  }

  /** Зашифровать значение для записи в базу: `v1:<iv>:<tag>:<шифротекст>` в base64. */
  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [FORMAT, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
  }

  /**
   * Расшифровать значение из базы.
   *
   * @throws AppSecretsError — чужой формат, другой ключ или подменённый шифротекст.
   */
  open(sealed: string): string {
    const [format, iv, tag, data] = sealed.split(':');
    if (format !== FORMAT || !iv || !tag || data === undefined) throw new AppSecretsError('значение не зашифровано ключом приложения');
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new AppSecretsError('секрет не расшифрован: другой ключ узла или значение изменено');
    }
  }

  /** Маска для страницы настроек: последние четыре знака; короткое значение — только «задан». */
  static mask(plain: string | null | undefined): string | null {
    if (!plain) return null;
    return plain.length > 8 ? `…${plain.slice(-4)}` : '…';
  }
}
