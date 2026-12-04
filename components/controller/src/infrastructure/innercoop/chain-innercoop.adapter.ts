import { Injectable } from '@nestjs/common';
import type { IChainPort, InnerChainAction, InnerTransactResult } from '@coopenomics/innercoop';
import { Checksum160, Checksum256, Float64, UInt128, UInt64 } from '@wharfkit/antelope';
import { BlockchainService } from '~/infrastructure/blockchain/blockchain.service';

/**
 * Ключ индекса, приведённый к типу индекса (487-46, 04.12.2026).
 *
 * Клиент цепи (`@wharfkit/contract`) считает любую строку именем аккаунта
 * (`Name.from`). Приложение каталога зовёт порт по сети, и типизированный
 * ключ (`UInt128`, контрольная сумма) приходит строкой: без приведения узел
 * получал испорченный ключ и отказывал «Unexpected content found while
 * parsing character string» — договор пайщика с участком не читался.
 * Ключ-имя и уже типизированный ключ проходят как есть.
 */
export function typedIndexKey(key: unknown, keyType?: string): unknown {
  if (typeof key !== 'string') return key;
  switch (keyType) {
    case 'i128':
      return UInt128.from(key);
    case 'sha256':
      return Checksum256.from(key);
    case 'ripemd160':
      return Checksum160.from(key);
    case 'float64':
      return Float64.from(Number(key));
    case 'i64':
      // У индекса i64 ключ бывает и числом, и именем: число — только из цифр.
      return /^\d+$/.test(key) ? UInt64.from(key) : key;
    default:
      return key;
  }
}

/**
 * Реализация `IChainPort` поверх сервиса цепи ядра.
 *
 * Открыты три операции из большого сервиса: назначить подписанта, провести
 * действия, прочитать таблицу. Остальное там — заведение аккаунтов, смена
 * ключей, пополнение ресурсов — работа ядра, расширению она не нужна.
 *
 * Транзиентности здесь нет намеренно: `initialize` задаёт подписанта на
 * экземпляре, и расширения работают с тем же экземпляром, что и ядро, — как
 * было до появления порта.
 */
@Injectable()
export class ChainInnercoopAdapter implements IChainPort {
  constructor(private readonly blockchainService: BlockchainService) {}

  initialize(username: string, wif: string): void {
    this.blockchainService.initialize(username, wif);
  }

  async transact(
    action: InnerChainAction | InnerChainAction[],
    broadcast = true
  ): Promise<InnerTransactResult> {
    return this.blockchainService.transact(action, broadcast);
  }

  async getAllRows<T = any>(code: string, scope: string, tableName: string): Promise<T[]> {
    return this.blockchainService.getAllRows<T>(code, scope, tableName);
  }

  async queryRows<T = any>(
    code: string,
    scope: string,
    tableName: string,
    options: { indexPosition?: string; keyType?: string; from?: string | number; to?: string | number; maxRows?: number }
  ): Promise<T[]> {
    // Вид индекса и тип ключа контракт описывает широко — приведение на границе, как у `getSingleRow`.
    const typed = { ...options, from: typedIndexKey(options.from, options.keyType), to: typedIndexKey(options.to, options.keyType) };
    return this.blockchainService.query<T>(code, scope, tableName, typed as Parameters<BlockchainService['query']>[3]);
  }

  async getSingleRow<T = any>(
    code: string,
    scope: string,
    tableName: string,
    primaryKey: unknown,
    indexPosition?: string,
    keyType?: string
  ): Promise<T | null> {
    // Ключ и вид индекса контракт описывает широко: их представление задаёт SDK
    // узла, а контракт от SDK не зависит. Приведение — здесь, на границе.
    return this.blockchainService.getSingleRow<T>(
      code,
      scope,
      tableName,
      typedIndexKey(primaryKey, keyType) as Parameters<BlockchainService['getSingleRow']>[3],
      indexPosition as Parameters<BlockchainService['getSingleRow']>[4],
      keyType as Parameters<BlockchainService['getSingleRow']>[5]
    );
  }
}
