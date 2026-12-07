import { TransactResult } from '@wharfkit/session';
import { SovietContract } from 'cooptypes';
import { useSessionStore } from 'src/entities/Session';
import { useGlobalStore } from 'src/shared/store';
import { useSystemStore } from 'src/entities/System/model';

/**
 * Снятие своего голоса членом совета: повторное нажатие на выбранную кнопку
 * голоса. Снятие проводит сам член совета своим ключом без подписи голоса:
 * контракт отказывает, если голоса нет или решение уже утверждено.
 */
export function useCancelVote() {
  const { info } = useSystemStore();

  async function cancelVote(decision_id: number): Promise<TransactResult | undefined> {
    const session = useSessionStore();

    const data: SovietContract.Actions.Decisions.CancelVote.ICancelVote = {
      coopname: info.coopname,
      member: session.username,
      decision_id,
    };

    return useGlobalStore().transact({
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Decisions.CancelVote.actionName,
      authorization: [
        {
          actor: session.username,
          permission: 'active',
        },
      ],
      data,
    });
  }

  return { cancelVote };
}
