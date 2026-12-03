import { Resolver, Query, Mutation, Args } from '@nestjs/graphql';
import { BranchService } from '../services/branch.service';
import { GetBranchesGraphQLInput } from '../dto/get-branches-input.dto';
import { BranchDTO } from '../dto/branch.dto';
import {
  GqlJwtAuthGuard,
  CurrentUser,
  GenerateDocumentOptionsInputDTO,
  GeneratedDocumentDTO,
  RequireRight,
  RightsGuard,
} from '@coopenomics/extension-kit';
import { UseGuards } from '@nestjs/common';
import { CreateBranchGraphQLInput } from '../dto/create-branch-input.dto';
import { EditBranchGraphQLInput } from '../dto/edit-branch-input.dto';
import { DeleteBranchGraphQLInput } from '../dto/delete-branch-input.dto';
import { AddTrustedAccountGraphQLInput } from '../dto/add-trusted-account-input.dto';
import { DeleteTrustedAccountGraphQLInput } from '../dto/delete-trusted-account-input.dto';
import { SetBranchPrivateGraphQLInput } from '../dto/set-branch-private-input.dto';
import { AddBranchWhitelistGraphQLInput } from '../dto/add-branch-whitelist-input.dto';
import { DeleteBranchWhitelistGraphQLInput } from '../dto/delete-branch-whitelist-input.dto';
import { SelectBranchInputDTO } from '../dto/select-branch-input.dto';
import type { IMonoAccount } from '@coopenomics/innercoop';
import { SelectBranchGenerateDocumentInputDTO } from '../../document/documents-dto/select-branch-document.dto';
import { BranchEstablishmentDecisionGenerateDocumentInputDTO } from '../../document/documents-dto/branch-establishment-decision-document.dto';
@Resolver(() => BranchDTO)
export class BranchResolver {
  constructor(private readonly branchService: BranchService) {}

  @Query(() => [BranchDTO], {
    name: 'getBranches',
    description: 'Получить список кооперативных участков',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'read')
  async getBranches(
    @Args('data', { type: () => GetBranchesGraphQLInput }) data: GetBranchesGraphQLInput,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<BranchDTO[]> {
    // имя текущего пайщика нужно, чтобы вычислить доступность приватных участков (is_available)
    return this.branchService.getBranches(data, currentUser?.username);
  }

  @Mutation(() => BranchDTO, { name: 'createBranch', description: 'Создать кооперативный участок' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async createBranch(
    @Args('data', { type: () => CreateBranchGraphQLInput }) data: CreateBranchGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.createBranch(data);
  }

  @Mutation(() => BranchDTO, { name: 'editBranch', description: 'Изменить кооперативный участок' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async editBranch(@Args('data', { type: () => EditBranchGraphQLInput }) data: EditBranchGraphQLInput): Promise<BranchDTO> {
    return this.branchService.editBranch(data);
  }

  @Mutation(() => Boolean, { name: 'deleteBranch', description: 'Удалить кооперативный участок' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async deleteBranch(
    @Args('data', { type: () => DeleteBranchGraphQLInput }) data: DeleteBranchGraphQLInput
  ): Promise<boolean> {
    return this.branchService.deleteBranch(data);
  }

  @Mutation(() => BranchDTO, {
    name: 'addTrustedAccount',
    description: 'Добавить доверенное лицо кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async addTrustedAccount(
    @Args('data', { type: () => AddTrustedAccountGraphQLInput }) data: AddTrustedAccountGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.addTrustedAccount(data);
  }

  @Mutation(() => BranchDTO, {
    name: 'deleteTrustedAccount',
    description: 'Удалить доверенное лицо кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async deleteTrustedAccount(
    @Args('data', { type: () => DeleteTrustedAccountGraphQLInput }) data: DeleteTrustedAccountGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.deleteTrustedAccount(data);
  }

  @Mutation(() => BranchDTO, {
    name: 'setBranchPrivate',
    description: 'Установить приватность кооперативного участка (выбор только из белого списка)',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async setBranchPrivate(
    @Args('data', { type: () => SetBranchPrivateGraphQLInput }) data: SetBranchPrivateGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.setBranchPrivate(data);
  }

  @Mutation(() => BranchDTO, {
    name: 'addBranchWhitelist',
    description: 'Добавить пайщика в белый список приватного кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async addBranchWhitelist(
    @Args('data', { type: () => AddBranchWhitelistGraphQLInput }) data: AddBranchWhitelistGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.addBranchWhitelist(data);
  }

  @Mutation(() => BranchDTO, {
    name: 'deleteBranchWhitelist',
    description: 'Удалить пайщика из белого списка приватного кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Branch', 'manage')
  async deleteBranchWhitelist(
    @Args('data', { type: () => DeleteBranchWhitelistGraphQLInput }) data: DeleteBranchWhitelistGraphQLInput
  ): Promise<BranchDTO> {
    return this.branchService.deleteBranchWhitelist(data);
  }

  @Mutation(() => Boolean, { name: 'selectBranch', description: 'Выбрать кооперативный участок' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('BranchChoice', 'select:own', { owner: 'data.username' })
  async selectBranch(
    @Args('data', { type: () => SelectBranchInputDTO }) data: SelectBranchInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<boolean> {
    // заявление подаётся только за себя — имя из JWT, не из тела запроса
    return this.branchService.selectBranch(data, currentUser?.username);
  }

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateSelectBranchDocument',
    description: 'Сгенерировать документ, подтверждающий выбор кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('BranchChoice', 'select:own', { owner: 'data.username' })
  async generateSelectBranchDocument(
    @Args('data', { type: () => SelectBranchGenerateDocumentInputDTO }) data: SelectBranchGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options: GenerateDocumentOptionsInputDTO
  ): Promise<GeneratedDocumentDTO> {
    return this.branchService.generateSelectBranchDocument(data, options);
  }

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateBranchEstablishmentDecision',
    description: 'Сгенерировать решение совета об учреждении кооперативного участка',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DecisionDocument', 'generate')
  async generateBranchEstablishmentDecision(
    @Args('data', { type: () => BranchEstablishmentDecisionGenerateDocumentInputDTO })
    data: BranchEstablishmentDecisionGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options?: GenerateDocumentOptionsInputDTO
  ): Promise<GeneratedDocumentDTO> {
    return this.branchService.generateBranchEstablishmentDecision(data, options);
  }
}
