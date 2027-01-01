/**
 * Фаза 04b — активация УХД-договора председателя через `chairmanConfirmApprove`.
 *
 * Phase 04 создаёт Contributor через Capital flow (Generate → Sign → Complete),
 * но возвращённый row остаётся в статусе `pending` — для активации совет
 * должен утвердить пакет одобрения, который Capital поставил в очередь
 * (`Soviet::make_pending_approve` внутри `capital::regcontrib`). При обычном
 * boot:extra (5 членов совета) утверждение идёт через стандартный flow
 * голосования; для plain boot или быстрого «пропуска» одобрения по shortcut'у
 * для одного председателя — этого не происходит.
 *
 * Без активного УХД любая попытка обновить ставку/часы/назначить мастера
 * валится с «Договор УХД с пайщиком не активен».
 *
 * Идемпотентно: если УХД уже active — фаза no-op.
 */
import Blockchain from '../../../blockchain'
import config from '../../../configs'
import { approveContributorContract } from '../approve-contributor'

const CHAIRMAN = 'ant'

export async function phase04b(): Promise<void> {
  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()
  await approveContributorContract(blockchain, CHAIRMAN)
}
