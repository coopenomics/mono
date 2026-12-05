import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { TableStore } from '@coopenomics/extension-kit';
import { APP_PORT_GRANT_STORE } from '../../infrastructure/database/apps-catalog-proxy-stores';
import { AppPortGrantRecord, type AppPortGrantPrevious } from '../../infrastructure/records/app-port-grant.record';
import { GRANTABLE_PORT_NAMES } from './remote-ports.catalog';

/** Действие цепи в заявке: `контракт::действие` именами цепи. */
const CHAIN_ACTION = /^[a-z1-5.]{1,13}::[a-z1-5.]{1,13}$/;

/** Что приложение заявило в манифесте пакета (`coopenomics.ports`, `coopenomics.chainActions`). */
export interface AppPortDeclaration {
  ports: string[];
  chainActions: string[];
}

/**
 * Права из манифеста без лишнего: неизвестные порты и действия в неверной
 * записи отбрасываются — опечатка в манифесте не должна стать доступом,
 * который никто не проверял. Один разбор для заявки и для согласия.
 */
export function normalizeDeclaration(declared: AppPortDeclaration): AppPortDeclaration {
  return {
    ports: [...new Set(declared.ports)].filter((p) => GRANTABLE_PORT_NAMES.has(p)).sort(),
    chainActions: [...new Set(declared.chainActions)].filter((a) => CHAIN_ACTION.test(a)).sort(),
  };
}

/** sha256 токена приложения: в базе лежит только он. */
export function hashAppToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Заявки приложений каталога на порты ядра (487-17).
 *
 * Установка приложения заводит заявку и получает токен; контейнер приложения
 * предъявляет токен в каждом вызове порта. Снятие приложения стирает заявку —
 * токен перестаёт работать сразу, ждать его истечения незачем.
 *
 * Обновление (487-54): новый ключ выпускается рядом с прежним. Прежняя версия
 * работает прежним ключом и с прежними правами, пока оркестратор не
 * подтвердит новую версию (`commit`) либо не вернёт прежнюю (`rollback`).
 * До 05.12.2026 новый ключ сразу затирал прежний, и работающая версия
 * получала отказ на каждом порту, если новая не вставала.
 */
@Injectable()
export class AppPortGrantsService {
  constructor(
    @Inject(APP_PORT_GRANT_STORE) private readonly store: TableStore<AppPortGrantRecord>,
  ) {}

  /**
   * Завести или заменить заявку пакета. Неизвестные порты и действия в
   * неверной записи отбрасываются: опечатка в манифесте не должна стать
   * доступом, который никто не проверял.
   *
   * @returns Токен приложения. Отдаётся один раз — в базе остаётся его хэш.
   */
  async issue(packageId: string, declared: AppPortDeclaration): Promise<{ token: string; ports: string[]; chainActions: string[] }> {
    const { ports, chainActions } = normalizeDeclaration(declared);
    const token = `apt_${randomBytes(32).toString('hex')}`;
    const now = new Date();
    const fields = { tokenHash: hashAppToken(token), ports, chainActions, updatedAt: now };
    const current = await this.store.findOne({ packageId });
    if (current) {
      // Права работающей версии остаются в силе до подтверждения новой.
      const previous: AppPortGrantPrevious = { ports: current.ports, chainActions: current.chainActions, registries: current.registries ?? null };
      await this.store.update({ packageId }, { ...fields, previousTokenHash: current.tokenHash, previous });
    } else await this.store.insert({ packageId, ...fields, createdAt: now });
    return { token, ports, chainActions };
  }

  /** Новая версия встала: прежний ключ больше не принимается. */
  async commit(packageId: string): Promise<void> {
    await this.store.update({ packageId }, { previousTokenHash: null, previous: null, updatedAt: new Date() });
  }

  /**
   * Новая версия не встала: заявка возвращается к прежней версии — её ключу,
   * портам, действиям цепи и реестрам.
   *
   * @returns Реестры прежней версии для повторной раскладки; `undefined` — возвращать нечего.
   */
  async rollback(packageId: string): Promise<{ registries: unknown } | undefined> {
    const current = await this.store.findOne({ packageId });
    if (!current?.previousTokenHash || !current.previous) return undefined;
    const { ports, chainActions, registries } = current.previous;
    await this.store.update(
      { packageId },
      { tokenHash: current.previousTokenHash, ports, chainActions, registries, previousTokenHash: null, previous: null, updatedAt: new Date() },
    );
    return { registries };
  }

  /** Стереть заявку пакета: его токен больше не принимается. */
  async revoke(packageId: string): Promise<void> {
    await this.store.delete({ packageId });
  }

  /** Заявка по токену приложения; `null` — токен неизвестен или отозван. */
  /** Заявка установленного пакета; `null` — пакет не установлен. */
  async byPackage(packageId: string): Promise<AppPortGrantRecord | null> {
    return this.store.findOne({ packageId });
  }

  async byToken(token: string): Promise<AppPortGrantRecord | null> {
    if (!token.startsWith('apt_')) return null;
    const hash = hashAppToken(token);
    const current = await this.store.findOne({ tokenHash: hash });
    if (current) return current;
    // Прежняя версия во время обновления — с прежними правами, не с новыми.
    const updating = await this.store.findOne({ previousTokenHash: hash });
    if (!updating?.previous) return null;
    const { ports, chainActions, registries } = updating.previous;
    return { ...updating, tokenHash: hash, ports, chainActions, registries };
  }
}
