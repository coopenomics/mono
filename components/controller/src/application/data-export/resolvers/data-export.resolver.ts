import { UseGuards } from '@nestjs/common';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  CurrentUser,
  GqlJwtAuthGuard,
  PaginationInputDTO,
  RequireRight,
  RightsGuard,
  type PaginationResult,
} from '@coopenomics/extension-kit';
import {
  ConfirmDataExportInputDTO,
  DataExportChallengeDTO,
  DataExportConfigDTO,
  DataExportDownloadTokenDTO,
  DataExportJobDTO,
  PaginatedDataExportJobsDTO,
  RequestDataExportChallengeInputDTO,
  ResendDataExportChallengeInputDTO,
} from '../dto/data-export.dto';
import { DataExportService } from '../services/data-export.service';

interface ICurrentUser {
  id: string;
  username: string;
  role: string;
}

interface GraphqlRequestContext {
  req?: { ip?: string };
}

@Resolver()
@UseGuards(GqlJwtAuthGuard, RightsGuard)
export class DataExportResolver {
  constructor(private readonly dataExportService: DataExportService) {}

  @Query(() => DataExportConfigDTO, {
    name: 'dataExportConfig',
    description: 'Получить доступный способ подтверждения и настройки выгрузки данных кооператива',
  })
  @RequireRight('DataExport', 'manage')
  async dataExportConfig(@CurrentUser() user: ICurrentUser): Promise<DataExportConfigDTO> {
    return this.dataExportService.getConfig(user.id);
  }

  @Query(() => PaginatedDataExportJobsDTO, {
    name: 'dataExportJobs',
    description: 'Получить историю заданий выгрузки данных кооператива',
  })
  @RequireRight('DataExport', 'manage')
  async dataExportJobs(
    @Args('options', { type: () => PaginationInputDTO, nullable: true }) options?: PaginationInputDTO,
  ): Promise<PaginationResult<DataExportJobDTO>> {
    return this.dataExportService.listJobs(options);
  }

  @Mutation(() => DataExportChallengeDTO, {
    name: 'requestDataExportChallenge',
    description: 'Запросить двухфакторное подтверждение запуска выгрузки реестров и документов кооператива',
  })
  @RequireRight('DataExport', 'manage')
  async requestDataExportChallenge(
    @Args('data', { type: () => RequestDataExportChallengeInputDTO }) data: RequestDataExportChallengeInputDTO,
    @CurrentUser() user: ICurrentUser,
    @Context() ctx?: GraphqlRequestContext,
  ): Promise<DataExportChallengeDTO> {
    return this.dataExportService.requestChallenge(
      { id: user.id, username: user.username, ip: ctx?.req?.ip ?? null },
      data,
    );
  }

  @Mutation(() => DataExportChallengeDTO, {
    name: 'resendDataExportChallengeCode',
    description: 'Повторно отправить одноразовый код подтверждения выгрузки на электронную почту',
  })
  @RequireRight('DataExport', 'manage')
  async resendDataExportChallengeCode(
    @Args('data', { type: () => ResendDataExportChallengeInputDTO }) data: ResendDataExportChallengeInputDTO,
    @CurrentUser() user: ICurrentUser,
    @Context() ctx?: GraphqlRequestContext,
  ): Promise<DataExportChallengeDTO> {
    return this.dataExportService.resendChallengeCode(
      { id: user.id, username: user.username, ip: ctx?.req?.ip ?? null },
      data.challengeToken,
    );
  }

  @Mutation(() => DataExportJobDTO, {
    name: 'confirmDataExport',
    description: 'Подтвердить одноразовый код и поставить выгрузку реестров и документов в фоновую очередь',
  })
  @RequireRight('DataExport', 'manage')
  async confirmDataExport(
    @Args('data', { type: () => ConfirmDataExportInputDTO }) data: ConfirmDataExportInputDTO,
    @CurrentUser() user: ICurrentUser,
    @Context() ctx?: GraphqlRequestContext,
  ): Promise<DataExportJobDTO> {
    return this.dataExportService.confirmExport(
      { id: user.id, username: user.username, ip: ctx?.req?.ip ?? null },
      data,
    );
  }

  @Mutation(() => DataExportDownloadTokenDTO, {
    name: 'issueDataExportDownloadToken',
    description: 'Выпустить временную одноразовую ссылку для скачивания готового архива выгрузки',
  })
  @RequireRight('DataExport', 'manage')
  async issueDataExportDownloadToken(
    @Args('jobId', { type: () => String }) jobId: string,
    @CurrentUser() user: ICurrentUser,
    @Context() ctx?: GraphqlRequestContext,
  ): Promise<DataExportDownloadTokenDTO> {
    return this.dataExportService.issueDownloadToken(
      { id: user.id, username: user.username, ip: ctx?.req?.ip ?? null },
      jobId,
    );
  }

  @Mutation(() => DataExportJobDTO, {
    name: 'deleteDataExportJob',
    description: 'Удалить готовый файл выгрузки с сервера до истечения 24-часового срока хранения',
  })
  @RequireRight('DataExport', 'manage')
  async deleteDataExportJob(
    @Args('jobId', { type: () => String }) jobId: string,
    @CurrentUser() user: ICurrentUser,
    @Context() ctx?: GraphqlRequestContext,
  ): Promise<DataExportJobDTO> {
    return this.dataExportService.deleteJobArtifact(
      { id: user.id, username: user.username, ip: ctx?.req?.ip ?? null },
      jobId,
    );
  }
}
