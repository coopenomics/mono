import { Args, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { GqlJwtAuthGuard, RequireRight, RightsGuard } from '@coopenomics/extension-kit';
import {
  CheckPermissionKeyInputDTO,
  CheckPermissionKeyResultDTO,
  PermissionIndexStatusDTO,
} from '../dto/document-verifier.dto';
import { DocumentVerifierService } from '../services/document-verifier.service';

@Resolver()
export class DocumentVerifierResolver {
  constructor(private readonly verifierService: DocumentVerifierService) {}

  @Query(() => CheckPermissionKeyResultDTO, {
    name: 'checkPermissionKey',
    description:
      'Проверить, был ли указанный публичный ключ активен у аккаунта подписанта на момент подписания документа по локальной истории ключей кооператива.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Document', ['verify'])
  async checkPermissionKey(
    @Args('data', { type: () => CheckPermissionKeyInputDTO })
    data: CheckPermissionKeyInputDTO
  ): Promise<CheckPermissionKeyResultDTO> {
    return this.verifierService.checkPermissionKey(data);
  }

  @Query(() => PermissionIndexStatusDTO, {
    name: 'getPermissionIndexStatus',
    description: 'Получить состояние синхронизации локального индекса истории ключей аккаунтов кооператива.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Document', ['verify'])
  async getPermissionIndexStatus(): Promise<PermissionIndexStatusDTO> {
    return this.verifierService.getPermissionIndexStatus();
  }
}
