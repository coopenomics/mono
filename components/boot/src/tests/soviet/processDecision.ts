import { SovietContract } from 'cooptypes'
import { getTotalRamUsage } from '../../utils/getTotalRamUsage'
import type Blockchain from '../../blockchain'
import { signVote } from '../shared/signVote'
import { signProtocol } from '../shared/signProtocol'

// Голосующие члены совета на тестовом стенде (`pnpm run reboot:extra` создаёт
// расширенный совет из 5 человек). Soviet-контракт требует консенсус по
// большинству — 3+ голоса из 5. Голосуем тремя (chairman + 2 member): минимум
// для прохождения. Все члены используют один и тот же default_public_key
// (см. infra.ts:407 — changeKey всем установлен config.default_public_key),
// поэтому транзакция подписывается тем же WIF, и расширять signing-pool не нужно.
const VOTERS: ReadonlyArray<string> = ['ant', 'petr', 'anna']
const COOP = 'voskhod'
const CHAIRMAN = 'ant'

/**
 * Голосует за решение и утверждает его протоколом одной транзакцией.
 *
 * Голоса и протокол подписаны по-настоящему: контракт проверяет привязку хэша голоса
 * к решению и принадлежность ключа подписи разрешению аккаунта, поэтому фиксированные
 * заготовки больше не проходят.
 */
export async function processDecision(blockchain: Blockchain, decisionId: number) {
  // «Робот совета» (приложение autoboard стенда) голосует ключами членов совета
  // и утверждает решения сам, параллельно тесту. Поэтому голоса и утверждение
  // берутся по строке решения: недостающие голоса, утверждение — если его ещё
  // нет; решения нет — робот его уже исполнил. Отказ цепи из-за того, что робот
  // успел между чтением строки и транзакцией, — повтор по новому чтению (C28-111).
  for (let attempt = 1; ; attempt++) {
    try {
      await processDecisionOnce(blockchain, decisionId)
      return
    }
    catch (e) {
      if (attempt >= 3 || !/уже голосовал|не найдено|not found|уже утвержд|already/i.test(String(e)))
        throw e
    }
  }
}

async function decisionRow(blockchain: Blockchain, decisionId: number): Promise<SovietContract.Tables.Decisions.IDecision | undefined> {
  const rows = await blockchain.getTableRows(
    SovietContract.contractName.production,
    COOP,
    SovietContract.Tables.Decisions.tableName,
    1,
    String(decisionId),
    String(decisionId),
  )
  return (rows as SovietContract.Tables.Decisions.IDecision[]).find(r => Number(r.id) === decisionId)
}

async function processDecisionOnce(blockchain: Blockchain, decisionId: number) {
  const row = await decisionRow(blockchain, decisionId)
  if (!row)
    return
  const voters = VOTERS.filter(v => !row.votes_for.includes(v))
  const voteActions = await Promise.all(voters.map(async (voter) => {
    const voteData = await signVote(COOP, voter, decisionId)
    return {
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Decisions.VoteFor.actionName,
      authorization: [{ actor: voter, permission: 'active' }],
      data: voteData,
    }
  }))

  const authData: SovietContract.Actions.Decisions.Authorize.IAuthorize = {
    coopname: COOP,
    chairman: CHAIRMAN,
    decision_id: decisionId,
    document: await signProtocol(CHAIRMAN, decisionId),
    permission: 'active',
  }

  const execData: SovietContract.Actions.Decisions.Exec.IExec = {
    executer: CHAIRMAN,
    coopname: COOP,
    decision_id: decisionId,
  }

  const result = await blockchain.api.transact(
    {
      actions: [
        ...voteActions,
        ...(row.authorized
          ? []
          : [{
              account: SovietContract.contractName.production,
              name: SovietContract.Actions.Decisions.Authorize.actionName,
              // soviet::authorize и soviet::exec требуют require_auth(coopname) —
              // подпись председателя их не удовлетворяет (в отличие от votefor,
              // который принимает и пайщика, и кооператив). С actor: 'ant' вызов
              // падал «missing authority of voskhod».
              authorization: [{ actor: COOP, permission: 'active' }],
              data: authData,
            }]),
        {
          account: SovietContract.contractName.production,
          name: SovietContract.Actions.Decisions.Exec.actionName,
          authorization: [{ actor: COOP, permission: 'active' }],
          data: execData,
        },
      ],
    },
    {
      blocksBehind: 3,
      expireSeconds: 30,
    },
  )

  getTotalRamUsage(result)
}

/**
 * Отклоняет решение советом: три голоса «против» и отказ по большинству одной транзакцией.
 *
 * Контракт отклоняет решение, только когда против высказалось больше половины совета;
 * отказ вызывает обратный вызов процесса (например, возврат суммы заявления на
 * материальную помощь).
 */
export async function declineDecision(blockchain: Blockchain, decisionId: number) {
  const voteActions = await Promise.all(VOTERS.map(async voter => ({
    account: SovietContract.contractName.production,
    name: SovietContract.Actions.Decisions.VoteAgainst.actionName,
    authorization: [{ actor: voter, permission: 'active' }],
    data: await signVote(COOP, voter, decisionId, undefined, 'active', 'voteagainst'),
  })))

  const declineData: SovietContract.Actions.Decisions.Declinedec.IDeclineDecision = {
    coopname: COOP,
    decision_id: decisionId,
  }

  const result = await blockchain.api.transact(
    {
      actions: [
        ...voteActions,
        {
          account: SovietContract.contractName.production,
          name: SovietContract.Actions.Decisions.Declinedec.actionName,
          // declinedec требует require_auth(coopname), как authorize и exec.
          authorization: [{ actor: COOP, permission: 'active' }],
          data: declineData,
        },
      ],
    },
    { blocksBehind: 3, expireSeconds: 30 },
  )

  getTotalRamUsage(result)
}
