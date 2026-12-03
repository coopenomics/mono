import { Inject, Injectable } from '@nestjs/common';
import { PublicKey } from '@wharfkit/antelope';
import canonicalize from 'canonicalize';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import {
  CHAIN_PORT,
  COOP_CREDENTIAL_PORT,
  VAULT_PORT,
  type IChainPort,
  type ICoopCredentialPort,
  type InnerEndorsementCredential,
  type IVaultPort,
} from '@coopenomics/innercoop';

/** Имя порта ядра в манифесте приложения. */
export const COOP_CREDENTIAL_REMOTE_PORT = 'coopCredential';
export const COOP_CREDENTIAL_METHODS = [
  'getChainId',
  'getTrustChain',
  'getPermissionKey',
  'signDocument',
  'publishNetworkWebhookKey',
] as const;

/**
 * Пакеты, которым ядро подписывает документы ключом заверения кооператива.
 * Согласие председателя даёт право вызвать порт, этот перечень ограничивает
 * круг пакетов: ключ заверения подписывает и удостоверения CoopID, поэтому
 * приложение, просто заявившее порт, подписи не получает.
 */
const SIGNERS: readonly string[] = ['@voskhod/cardcoop'];

/**
 * Документы сети «Карта кооператора», которые кооператив подписывает: членство
 * и его отзыв, объявление оператора, самоподключение, анкета по гранту, её
 * доставка и запрос анкеты при входе с картой. Документ другого типа ядро не
 * подписывает.
 */
const SIGNABLE_TYPES: ReadonlySet<string> = new Set([
  'membership',
  'revocation',
  'coop_admission',
  'coop_connect',
  'disclosure_profile',
  'disclosure_delivered',
  'disclosure_request',
]);

/** Аккаунт сети карт в цепи и разрешение с ключом её уведомлений. */
const NETWORK_ACCOUNT = 'ano';
const WEBHOOK_PERMISSION = 'cardcoop';
const ACCOUNT = /^[a-z1-5.]{1,12}$/;
const FETCH_TIMEOUT_MS = 5_000;
const DOCUMENT_MAX = 64 * 1024;

/** Конверт подписанного документа: документ, подпись и цепочка признания. */
export interface CoopSignedDocument {
  payload: Record<string, unknown>;
  signature: string;
  chain: InnerEndorsementCredential[];
}

/**
 * Ключ заверения кооператива для приложения «Карта кооператора» (03.12.2026,
 * 487-41, решение владельца: ключ не покидает ядро).
 *
 * Прежде расширение `cardcoop` подписывало документы сети портом
 * `ICoopCredentialPort` в процессе ядра. Приложение живёт в своём контейнере,
 * и ядро подписывает за него: приложение присылает документ, ядро сверяет тип,
 * кооператив и сеть, само приводит документ к каноническому виду и подписывает
 * его. Ключ ядро не отдаёт ни в каком виде.
 *
 * Ключ уведомлений сети (`ano@cardcoop`) ядро публикует так же, как прежнее
 * расширение: адрес сети берётся из настроек приложения, которые задаёт
 * председатель, ключ ядро читает у сети само и подписывает изменение ключом
 * оператора из своего хранилища.
 */
@Injectable()
export class CoopCredentialRemote {
  constructor(
    @Inject(COOP_CREDENTIAL_PORT) private readonly credential: ICoopCredentialPort,
    @Inject(CHAIN_PORT) private readonly chain: IChainPort,
    @Inject(VAULT_PORT) private readonly vault: IVaultPort,
  ) {}

  /**
   * @throws DomainError `APPS_CATALOG_PROXY_COOP_CREDENTIAL_NOT_SIGNER` — пакет вне перечня подписантов;
   *   `APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID` — аргументы составлены неверно.
   */
  async call(packageId: string, method: string, args: unknown[]): Promise<unknown> {
    if (!SIGNERS.includes(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_COOP_CREDENTIAL_NOT_SIGNER', { package_id: packageId });
    }
    if (method === 'getChainId') return this.credential.getChainId();
    if (method === 'getTrustChain') return this.credential.getTrustChain();
    if (method === 'getPermissionKey') return this.permissionKey(packageId, args[0], args[1]);
    if (method === 'signDocument') return this.signDocument(packageId, args[0]);
    return this.publishNetworkWebhookKey(packageId, args[0]);
  }

  private permissionKey(packageId: string, account: unknown, permission: unknown): Promise<string | null> {
    if (typeof account !== 'string' || !ACCOUNT.test(account) || typeof permission !== 'string' || !ACCOUNT.test(permission)) {
      throw invalid(packageId, 'getPermissionKey');
    }
    return this.credential.getPermissionKey(account, permission);
  }

  /**
   * Подписать документ сети карт ключом заверения. Подпись накрывает
   * канонический образ документа целиком (RFC 8785), как в прежнем расширении.
   */
  private async signDocument(packageId: string, input: unknown): Promise<CoopSignedDocument> {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw invalid(packageId, 'signDocument');
    const payload = input as Record<string, unknown>;
    if (typeof payload.type !== 'string' || !SIGNABLE_TYPES.has(payload.type)) throw invalid(packageId, 'signDocument');
    if (payload.coopname !== platformSettings().coopname) throw invalid(packageId, 'signDocument');
    if (payload.chain_id !== (await this.credential.getChainId())) throw invalid(packageId, 'signDocument');
    const canonical = canonicalize(payload);
    if (canonical === undefined || canonical.length > DOCUMENT_MAX) throw invalid(packageId, 'signDocument');
    const signature = await this.credential.signWithCertKey(Buffer.from(canonical, 'utf8'));
    const chain = await this.credential.getTrustChain();
    return { payload, signature, chain };
  }

  /**
   * Довести ключ уведомлений сети в цепи до актуального. Идемпотентно:
   * совпадающий ключ не переписывается.
   *
   * @returns `published: true` — ключ в цепи изменён.
   */
  private async publishNetworkWebhookKey(packageId: string, apiUrl: unknown): Promise<{ published: boolean }> {
    const base = networkBase(apiUrl) ?? fail(packageId, 'publishNetworkWebhookKey');
    const wanted = await fetchNetworkKey(base);
    if (!wanted) return { published: false };
    const onChain = await this.credential.getPermissionKey(NETWORK_ACCOUNT, WEBHOOK_PERMISSION);
    if (onChain && normalize(onChain) === normalize(wanted)) return { published: false };

    // Подписывает оператор по делегированным правам, полномочие — от имени ano:
    // так же публикуется право заверения якоря.
    const operator = platformSettings().coopname;
    const wif = await this.vault.getWif(operator);
    if (!wif) return { published: false };
    this.chain.initialize(operator, wif);
    await this.chain.transact({
      account: 'eosio',
      name: 'updateauth',
      authorization: [{ actor: NETWORK_ACCOUNT, permission: 'active' }],
      data: {
        account: NETWORK_ACCOUNT,
        permission: WEBHOOK_PERMISSION,
        parent: 'active',
        auth: { threshold: 1, keys: [{ key: normalize(wanted), weight: 1 }], accounts: [], waits: [] },
      },
    });
    return { published: true };
  }
}

/**
 * Адрес сети карт: только https. http — для внутренних адресов стендов: петля,
 * зона `.int` и однословное имя службы в сети docker (`stub` подставной сети
 * Blackbox). Однословного имени нет в публичном DNS, поэтому открытый http по
 * нему не выходит в интернет.
 */
function networkBase(apiUrl: unknown): string | null {
  if (typeof apiUrl !== 'string' || apiUrl.length > 512) return null;
  try {
    const url = new URL(apiUrl);
    const host = url.hostname;
    const local = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.int') || /^[a-z0-9-]+$/i.test(host);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Открытая часть ключа уведомлений с самого узла сети; `null` — сеть не ответила. */
async function fetchNetworkKey(base: string): Promise<string | null> {
  const response = await fetch(`${base}/v1/webhooks/public-key`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { publicKey?: unknown };
  if (typeof body.publicKey !== 'string' || !body.publicKey) return null;
  try {
    return normalize(body.publicKey);
  } catch {
    return null;
  }
}

/** Ключ в одном написании: цепь отдаёт `EOS…`, сеть — `PUB_K1_…`, а это один и тот же ключ. */
function normalize(key: string): string {
  return PublicKey.from(key).toString();
}

function invalid(packageId: string, method: string): DomainError {
  return DomainError.badRequest('APPS_CATALOG_PROXY_COOP_CREDENTIAL_INVALID', { package_id: packageId, method });
}

function fail(packageId: string, method: string): never {
  throw invalid(packageId, method);
}
