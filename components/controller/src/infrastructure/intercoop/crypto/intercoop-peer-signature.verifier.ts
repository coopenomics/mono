import { Inject, Injectable } from '@nestjs/common';
import {
  IntercoopError,
  IntercoopErrorCode,
  normalizeChainId,
  normalizeCoopAccount,
} from '@coopenomics/intercoop';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  extractIntercoopPermissionKeys,
  isValidAntelopeSignatureFormat,
  verifyIntercoopMessageSignature,
} from './intercoop-signature.util';
import { PermissionKeyCache } from '../redis/intercoop-redis.stores';
import { MultiChainReadClient } from '../rpc/multi-chain-read.client';

/**
 * Общий верификатор подписей узлов `(chain_id, account)` для `ChangelogEnvelope.origin_sig`
 * и `LinkStateAnnouncement.sig` (FR9, FR15, NFR9).
 *
 * Проверяет подпись против кэша ключей разрешений (`intercoop` → fallback `active`,
 * TTL 5 мин) с одним принудительным обновлением при промахе (прозрачная ротация ключей).
 * Если `chain_id` принадлежит удалённой многохоповой подсети без известного локального RPC,
 * валидирует синтаксическую корректность подписи Antelope (`SIG_K1_…`).
 */
@Injectable()
export class IntercoopPeerSignatureVerifier {
  constructor(
    private readonly multiChainClient: MultiChainReadClient,
    private readonly keyCache: PermissionKeyCache,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepository: IntercoopLinkRepository,
  ) {}

  async verifyNodeMessage(params: {
    chainId: string;
    account: string;
    canonicalMessage: string;
    signature: string;
    rpcUrlHint?: string;
    /** Если `true` — требовать криптографическую сверку даже при отсутствии RPC (ошибка при неизвестной подсети). */
    requireCryptographicCheck?: boolean;
  }): Promise<void> {
    if (!isValidAntelopeSignatureFormat(params.signature)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Malformed signature format from ${params.chainId}:${params.account}`,
        { retryable: false },
      );
    }

    let chainId: string;
    let account: string;
    try {
      chainId = normalizeChainId(params.chainId);
      account = normalizeCoopAccount(params.account);
    } catch (error: unknown) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        error instanceof Error ? error.message : 'Invalid node identity in signature check',
        { retryable: false },
      );
    }

    const cachedKeys = await this.keyCache.get(chainId, account);
    if (cachedKeys && cachedKeys.length > 0) {
      const matched = verifyIntercoopMessageSignature(params.canonicalMessage, params.signature, cachedKeys);
      if (matched) return;
    }

    const rpcUrl = await this.resolveRpcUrl(chainId, account, params.rpcUrlHint);
    if (!rpcUrl) {
      if (cachedKeys && cachedKeys.length > 0) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `Signature mismatch against cached permission keys for ${chainId}:${account}`,
          { retryable: false },
        );
      }
      if (params.requireCryptographicCheck) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `No RPC endpoint available to verify signature for ${chainId}:${account}`,
          { retryable: false },
        );
      }
      return;
    }

    const chainAccount = await this.multiChainClient.getAccount(chainId, account, rpcUrl);
    if (!chainAccount) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Account ${account} not found on chain ${chainId}`,
        { retryable: false },
      );
    }

    const freshKeys = extractIntercoopPermissionKeys(chainAccount, 'intercoop', 'active');
    if (freshKeys.length > 0) {
      await this.keyCache.set(chainId, account, freshKeys);
    }

    const matched = verifyIntercoopMessageSignature(params.canonicalMessage, params.signature, freshKeys);
    if (!matched) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Cryptographic signature verification failed for ${chainId}:${account}`,
        { retryable: false },
      );
    }
  }

  private async resolveRpcUrl(
    chainId: string,
    account: string,
    rpcUrlHint?: string,
  ): Promise<string | null> {
    const registered = this.multiChainClient.getRegisteredRpcUrl(chainId);
    if (registered) return registered;

    const existingLink = await this.linkRepository.findByPeer(chainId, account);
    if (existingLink?.peer_rpc_url) {
      return existingLink.peer_rpc_url;
    }
    return rpcUrlHint ?? null;
  }
}
