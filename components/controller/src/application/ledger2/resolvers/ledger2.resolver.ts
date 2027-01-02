import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { GqlJwtAuthGuard, RequireRight, RightsGuard } from '@coopenomics/extension-kit';
import { Ledger2Service } from '../services/ledger2.service';
import { Ledger2AccountDTO } from '@coopenomics/extension-kit';
import { Ledger2WalletDTO } from '@coopenomics/extension-kit';
import { Ledger2HistoryResponseDTO } from '@coopenomics/extension-kit';
import { Ledger2PostingsResponseDTO } from '@coopenomics/extension-kit';
import { GetLedger2HistoryInputDTO } from '@coopenomics/extension-kit';
import { GetLedger2PostingsInputDTO } from '@coopenomics/extension-kit';
import { WalmoveInputDTO } from '../dto/walmove-input.dto';
import { Ledger2AdjustmentResultDTO } from '../dto/ledger2-adjustment-result.dto';
import { assertServedCoopname } from '~/shared/utils/assert-served-coopname';

/**
 * GraphQL фасад для ledger2. Единая точка для рабочего стола reports:
 * - AccountsPage использует getLedger2Accounts;
 * - WalletsPage использует getLedger2Wallets;
 * - OperationsPage использует getLedger2History;
 * - корректировки председателя — мутации walmoveWallets / revertOperation
 *   (роль `chairman` обязательна; member-роль не разрешает писать).
 */
@Resolver()
export class Ledger2Resolver {
  constructor(private readonly service: Ledger2Service) {}

  @Query(() => [Ledger2AccountDTO], {
    name: 'getLedger2Accounts',
    description:
      'Актуальные балансы счетов кооператива из ledger2::accounts (id ×1000).',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Ledger', 'read')
  getLedger2Accounts(
    @Args('coopname', { type: () => String }) coopname: string,
  ): Promise<Ledger2AccountDTO[]> {
    assertServedCoopname(coopname, 'LEDGER2_COOPERATIVE_NOT_SERVED');
    return this.service.getAccounts(coopname);
  }

  @Query(() => [Ledger2WalletDTO], {
    name: 'getLedger2Wallets',
    description:
      'Общекооперативные кошельки из ledger2::wallets (eosio::name w.<contract>.<waltype>). ' +
      'Кошельки пайщиков живут в контракте soviet — сюда не попадают.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Ledger', 'read')
  getLedger2Wallets(
    @Args('coopname', { type: () => String }) coopname: string,
  ): Promise<Ledger2WalletDTO[]> {
    assertServedCoopname(coopname, 'LEDGER2_COOPERATIVE_NOT_SERVED');
    return this.service.getWallets(coopname);
  }

  @Query(() => Ledger2HistoryResponseDTO, {
    name: 'getLedger2History',
    description:
      'История операций ledger2 с серверными фильтрами (action/accountId/username/date-range).',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Ledger', 'read')
  getLedger2History(
    @Args('input', { type: () => GetLedger2HistoryInputDTO }) input: GetLedger2HistoryInputDTO,
  ): Promise<Ledger2HistoryResponseDTO> {
    assertServedCoopname(input.coopname, 'LEDGER2_COOPERATIVE_NOT_SERVED');
    return this.service.getHistory(input);
  }

  @Query(() => Ledger2PostingsResponseDTO, {
    name: 'getLedger2Postings',
    description:
      'Реестр проводок: пары debit+credit (Дт/Кт/Сумма), восстановленные из blockchain_actions ' +
      'по правилу «ближайший parent apply». Источник для фронт-страницы «Реестр проводок».',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Ledger', 'read')
  getLedger2Postings(
    @Args('input', { type: () => GetLedger2PostingsInputDTO }) input: GetLedger2PostingsInputDTO,
  ): Promise<Ledger2PostingsResponseDTO> {
    assertServedCoopname(input.coopname, 'LEDGER2_COOPERATIVE_NOT_SERVED');
    return this.service.getPostings(input);
  }

  @Mutation(() => Ledger2AdjustmentResultDTO, {
    name: 'walmoveWallets',
    description:
      'Перевод между кошельками одного бух.счёта (operation o.adj.walmove). ' +
      'Только председатель. Backend проверяет связь wallet→account до подписания.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Ledger', 'move')
  walmoveWallets(
    @Args('input', { type: () => WalmoveInputDTO }) input: WalmoveInputDTO,
  ): Promise<Ledger2AdjustmentResultDTO> {
    assertServedCoopname(input.coopname, 'LEDGER2_COOPERATIVE_NOT_SERVED');
    return this.service.walmove(input);
  }
}
