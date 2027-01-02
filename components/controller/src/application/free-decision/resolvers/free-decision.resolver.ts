import { Resolver, Mutation, Args } from '@nestjs/graphql';
import { GqlJwtAuthGuard, GenerateDocumentOptionsInputDTO, GeneratedDocumentDTO, RequireRight, RightsGuard, DOCUMENT_GENERATION_THROTTLE, CurrentUser } from '@coopenomics/extension-kit';
import { UseGuards } from '@nestjs/common';
import { ProjectFreeDecisionGenerateDocumentInputDTO } from '../../document/documents-dto/project-free-decision-document.dto';
import { Throttle } from '@nestjs/throttler';
import { PublishProjectFreeDecisionInputDTO } from '../dto/publish-project-free-decision-input.dto';
import { CreatedProjectFreeDecisionDTO } from '../dto/created-project-free-decision.dto';
import { CreateProjectFreeDecisionInputDTO } from '../dto/create-project-free-decision.dto';
import { FreeDecisionGenerateDocumentInputDTO } from '../../document/documents-dto/free-decision-document.dto';
import { FreeDecisionService } from '../services/free-decision.service';
import { AgendaWithDocumentsDTO } from '~/application/agenda/dto/agenda-with-documents.dto';

// Свободная повестка — инструмент совета: вопрос ставит председатель или
// член совета от своего имени. Право `FreeDecision` есть только у совета, а
// `username` в запросе обязан совпадать с вошедшим: иначе член совета подал бы
// вопрос от имени другого пайщика. Отдельная подача вопросов пайщиками — не
// этот функционал.
@Resolver()
export class FreeDecisionResolver {
  constructor(private readonly freeDecisionService: FreeDecisionService) {}

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateProjectOfFreeDecision',
    description: 'Сгенерировать документ проекта свободного решения',
  })
  @Throttle(DOCUMENT_GENERATION_THROTTLE)
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('FreeDecision', 'propose')
  async generateProjectOfFreeDecision(
    @Args('data', { type: () => ProjectFreeDecisionGenerateDocumentInputDTO })
    data: ProjectFreeDecisionGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options: GenerateDocumentOptionsInputDTO,
    @CurrentUser() currentUser: { username?: string }
  ): Promise<GeneratedDocumentDTO> {
    return this.freeDecisionService.generateProjectOfFreeDecision(data, options, currentUser?.username ?? '');
  }

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateFreeDecision',
    description: 'Сгенерировать протокол решения по предложенной повестке',
  })
  @Throttle(DOCUMENT_GENERATION_THROTTLE)
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('FreeDecision', 'generate')
  async generateFreeDecision(
    @Args('data', { type: () => FreeDecisionGenerateDocumentInputDTO })
    data: FreeDecisionGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options: GenerateDocumentOptionsInputDTO
  ): Promise<GeneratedDocumentDTO> {
    // Протокол утверждает председатель: `username` в запросе — автор решения,
    // а не обязательно вошедший (председатель собирает протокол по чужому вопросу).
    return this.freeDecisionService.generateFreeDecision(data, options);
  }

  @Mutation(() => AgendaWithDocumentsDTO, {
    name: 'publishProjectOfFreeDecision',
    nullable: true,
    description:
      'Опубликовать предложенную повестку и проект решения для голосования совета. Возвращает созданный пункт повестки (или null, если он ещё не проиндексирован) для немедленного отображения на фронте.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('FreeDecision', 'propose')
  async publishProjectOfFreeDecision(
    @Args('data', { type: () => PublishProjectFreeDecisionInputDTO })
    data: PublishProjectFreeDecisionInputDTO,
    @CurrentUser() currentUser: { username?: string }
  ): Promise<AgendaWithDocumentsDTO | null> {
    return this.freeDecisionService.publishProjectOfFreeDecision(data, currentUser?.username ?? '');
  }

  @Mutation(() => CreatedProjectFreeDecisionDTO, {
    name: 'createProjectOfFreeDecision',
    description:
      'Создать повестку дня и проект решения, и сохранить в хранилище для дальнейшей генерации документа и его публикации',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('FreeDecision', 'propose')
  async createProjectOfFreeDecision(
    @Args('data', { type: () => CreateProjectFreeDecisionInputDTO })
    data: CreateProjectFreeDecisionInputDTO
  ): Promise<CreatedProjectFreeDecisionDTO> {
    return this.freeDecisionService.createProjectOfFreeDecision(data);
  }
}
