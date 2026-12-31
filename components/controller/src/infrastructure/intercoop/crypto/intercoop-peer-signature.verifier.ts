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
  extractAccountSigningKeys,
  extractIntercoopPermissionKeys,
  isValidAntelopeSignatureFormat,
  normalizeAntelopePublicKey,
  verifyIntercoopMessageSignature,
} from './intercoop-signature.util';
import { PermissionKeyCache } from '../redis/intercoop-redis.stores';
import { MultiChainReadClient } from '../rpc/multi-chain-read.client';

export interface VerifyNodeMessageParams {
  chainId: string;
  account: string;
  canonicalMessage: string;
  signature: string;
  rpcUrlHint?: string;
  /** Если `true` — требовать криптографическую сверку даже при отсутствии RPC (ошибка при неизвестной подсети). */
  requireCryptographicCheck?: boolean;
}

export interface VerifyPeerPublicKeyParams {
  chainId: string;
  account: string;
  publicKey: string;
  /** Публичный ключ партнёра, уже подтверждённый `IntercoopAuthGuard` в текущем запросе. */
  authenticatedPublicKey?: string;
  rpcUrlHint?: string;
  /** Если `true` — требовать проверку против цепи даже при отсутствии RPC. */
  requireCryptographicCheck?: boolean;
}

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

  async verifyNodeMessage(params: VerifyNodeMessageParams): Promise<void> {
    if (!isValidAntelopeSignatureFormat(params.signature)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Malformed signature format from ${params.chainId}:${params.account}`,
        { retryable: false },
      );
    }

    const { chainId, account } = this.normalizeIdentity(params.chainId, params.account);
    const cachedKeys = await this.keyCache.get(chainId, account);
    if (cachedKeys && cachedKeys.length > 0) {
      const matched = verifyIntercoopMessageSignature(params.canonicalMessage, params.signature, cachedKeys);
      if (matched) return;
    }

    const rpcUrl = await this.resolveRpcUrl(chainId, account, params.rpcUrlHint);
    if (!rpcUrl) {
      this.handleMissingRpc(chainId, account, cachedKeys, params.requireCryptographicCheck);
      return;
    }

    await this.verifyWithFreshRpcKeys(chainId, account, rpcUrl, params.canonicalMessage, params.signature);
  }

  /**
   * Проверяет, что публичный ключ в подписи документа действительно принадлежит
   * действующему разрешению (`intercoop` или `active`) аккаунта партнёра `(chainId, account)`.
   */
  async verifyPeerPublicKey(params: VerifyPeerPublicKeyParams): Promise<void> {
    const normalizedTarget = this.normalizePublicKeyOrFail(params.publicKey);
    if (params.authenticatedPublicKey && this.samePublicKey(normalizedTarget, params.authenticatedPublicKey)) {
      return;
    }

    const { chainId, account } = this.normalizeIdentity(params.chainId, params.account);
    const cachedKeys = await this.keyCache.get(chainId, account);
    if (cachedKeys && cachedKeys.some((key) => this.samePublicKey(normalizedTarget, key))) {
      return;
    }

    const rpcUrl = await this.resolveRpcUrl(chainId, account, params.rpcUrlHint);
    if (!rpcUrl) {
      this.handleMissingRpc(chainId, account, cachedKeys, params.requireCryptographicCheck);
      return;
    }

    await this.verifyPublicKeyAgainstRpc(chainId, account, rpcUrl, normalizedTarget);
  }

  private normalizePublicKeyOrFail(rawKey: string): string {
    try {
      return normalizeAntelopePublicKey(rawKey);
    } catch {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Invalid signer public key format',
        { retryable: false },
      );
    }
  }

  private samePublicKey(normalizedTarget: string, candidate: string): boolean {
    try {
      return normalizeAntelopePublicKey(candidate) === normalizedTarget;
    } catch {
      return false;
    }
  }

  private async verifyPublicKeyAgainstRpc(
    chainId: string,
    account: string,
    rpcUrl: string,
    normalizedTarget: string,
  ): Promise<void> {
    const chainAccount = await this.multiChainClient.getAccount(chainId, account, rpcUrl);
    if (!chainAccount) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Account ${account} not found on chain ${chainId}`,
        { retryable: false },
      );
    }

    const signingKeys = extractAccountSigningKeys(chainAccount, ['intercoop', 'active']);
    if (!signingKeys.includes(normalizedTarget)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Document signer public key does not belong to account ${chainId}:${account}`,
        { retryable: false },
      );
    }
  }

  private normalizeIdentity(rawChainId: string, rawAccount: string): { chainId: string; account: string } {
    try {
      return {
        chainId: normalizeChainId(rawChainId),
        account: normalizeCoopAccount(rawAccount),
      };
    } catch (error: unknown) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        error instanceof Error ? error.message : 'Invalid node identity in signature check',
        { retryable: false },
      );
    }
  }

  private handleMissingRpc(
    chainId: string,
    account: string,
    cachedKeys: string[] | null,
    requireCryptographicCheck?: boolean,
  ): void {
    if (cachedKeys && cachedKeys.length > 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Signature mismatch against cached permission keys for ${chainId}:${account}`,
        { retryable: false },
      );
    }
    if (requireCryptographicCheck) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `No RPC endpoint available to verify signature for ${chainId}:${account}`,
        { retryable: false },
      );
    }
  }

  private async verifyWithFreshRpcKeys(
    chainId: string,
    account: string,
    rpcUrl: string,
    canonicalMessage: string,
    signature: string,
  ): Promise<void> {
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

    const matched = verifyIntercoopMessageSignature(canonicalMessage, signature, freshKeys);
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
