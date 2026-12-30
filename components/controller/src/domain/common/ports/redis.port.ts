export interface RedisPort {
  publish(channel: string, message: any): Promise<void>;
  subscribe(channel: string, handler: (message: any) => void): void;
  /** SET key value NX EX ttl — true, если ключ записан (не существовал). */
  setSingleUse(key: string, value: string, ttlSec: number): Promise<boolean>;
  /** Атомарно прочитать и удалить ключ (GETDEL) — single-use consume. */
  consumeSingleUse(key: string): Promise<string | null>;
  /** Прочитать строковое значение по ключу. */
  get(key: string): Promise<string | null>;
  /** Записать строковое значение с TTL в секундах (SET key value EX ttl). */
  set(key: string, value: string, ttlSec: number): Promise<void>;
  /** Перезаписать существующее значение с сохранением текущего TTL (SET key value KEEPTTL XX). */
  setKeepTtl(key: string, value: string): Promise<boolean>;
  /** Остаток времени жизни ключа в секундах (TTL key). */
  ttl(key: string): Promise<number>;
  /** Удалить один или несколько ключей. */
  del(...keys: string[]): Promise<void>;
  /** Увеличить счётчик на 1 и выставить TTL при первом создании. */
  incrWithTtl(key: string, ttlSec: number): Promise<number>;
  /**
   * Чтение hash целиком. Нужно тем, кто читает состояние, которое пишет не
   * контроллер, а соседний процесс (курсор синхронизации парсера). Пустой hash
   * и отсутствующий ключ Redis не различает — обе ситуации дают `null`.
   */
  hgetall(key: string): Promise<Record<string, string> | null>;
}

export const REDIS_PORT = Symbol('RedisPort');
