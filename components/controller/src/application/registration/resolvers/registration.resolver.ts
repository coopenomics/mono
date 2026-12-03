import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import {
  GqlJwtAuthGuard,
  createPaginationResult,
  PaginationInputDTO,
  PaginationResult,
  CurrentUser,
  GeneratedDocumentDTO,
  GenerateDocumentOptionsInputDTO,
  RequireRight,
  RightsGuard,
  DOCUMENT_GENERATION_THROTTLE,
} from '@coopenomics/extension-kit';
import { Throttle } from '@nestjs/throttler';
import { CandidateOutputDTO } from '../dto/candidate.dto';
import { CandidateFilterInputDTO } from '../dto/candidate-filter.dto';
import { CandidateIntakeDTO } from '../dto/candidate-intake.dto';
import { RegistrationService } from '../services/registration.service';
import { GenerateRegistrationDocumentsInputDTO } from '../dto/generate-registration-documents-input.dto';
import { GenerateRegistrationDocumentsOutputDTO } from '../dto/generate-registration-documents-output.dto';
import { ParticipantApplicationGenerateDocumentInputDTO } from '~/application/document/documents-dto/participant-application-document.dto';
import { ParticipantApplicationDecisionGenerateDocumentInputDTO } from '~/application/document/documents-dto/participant-application-decision-document.dto';
import { AccountDTO } from '~/application/account/dto/account.dto';
import { RegisterParticipantInputDTO } from '../dto/register-participant-input.dto';
import { GatewayPaymentDTO } from '~/application/gateway/dto/gateway-payment.dto';
import { CreateInitialPaymentInputDTO } from '~/application/gateway/dto/create-initial-payment-input.dto';
import { IMonoAccount } from '@coopenomics/innercoop';
import { RegistrationAgreementDTO } from '../dto/registration-agreement.dto';
import { AccountType, SchemaAccountType } from '~/application/account/enum/account-type.enum';

// Пагинированные результаты
const paginatedCandidatesResult = createPaginationResult(CandidateOutputDTO, 'PaginatedCandidates');

/**
 * GraphQL резолвер для запросов регистрации
 */
@Resolver()
export class RegistrationResolver {
  constructor(private readonly registrationService: RegistrationService) {}

  /**
   * Получение всех кандидатов с пагинацией
   */
  @Query(() => paginatedCandidatesResult, {
    name: 'candidates',
    description: 'Получение списка кандидатов с пагинацией, отсортированных по дате регистрации',
  })
  @UseGuards(GqlJwtAuthGuard)
  async getCandidates(
    @CurrentUser() currentUser: IMonoAccount,
    @Args('filter', { nullable: true }) filter?: CandidateFilterInputDTO,
    @Args('options', { nullable: true }) options?: PaginationInputDTO
  ): Promise<PaginationResult<CandidateOutputDTO>> {
    return await this.registrationService.getCandidates(currentUser, filter, options);
  }

  /**
   * Сведения заявителя о себе. Читает их тот, кто решает о приёме и ведёт
   * реестр пайщиков, — председатель и члены совета.
   */
  @Query(() => CandidateIntakeDTO, {
    name: 'getCandidateIntake',
    description:
      'Программа вступления и ответы заявителя на анкеты, объявленные расширениями. Доступно председателю и членам совета.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Registration', ['read:own', 'read:all'], { owner: 'username' })
  async getCandidateIntake(
    @Args('username', { type: () => String }) username: string
  ): Promise<CandidateIntakeDTO> {
    return this.registrationService.getCandidateIntake(username);
  }

  /**
   * Список оферт, требуемых при регистрации для данного типа аккаунта
   * (и опционально программы). Сливает платформенные + extension-
   * зарегистрированные через AgreementRegistry.
   */
  @Query(() => [RegistrationAgreementDTO], {
    name: 'getRegistrationAgreements',
    description:
      'Получить список оферт для регистрации пайщика заданного типа аккаунта и (опционально) программы. Сливает базовые платформенные оферты с теми, что зарегистрировали расширения.',
  })
  async getRegistrationAgreements(
    @Args('coopname', { type: () => String }) coopname: string,
    @Args('account_type', { type: () => SchemaAccountType }) accountType: AccountType,
    @Args('program_key', { type: () => String, nullable: true }) programKey?: string
  ): Promise<RegistrationAgreementDTO[]> {
    return this.registrationService.getRegistrationAgreements(coopname, accountType, programKey);
  }

  @Mutation(() => GenerateRegistrationDocumentsOutputDTO, {
    name: 'generateRegistrationDocuments',
    description:
      'Генерирует пакет документов для регистрации пайщика. Возвращает список документов с метаданными для отображения на фронтенде.',
  })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Registration', 'generate:own', { owner: 'data.username' })
  async generateRegistrationDocuments(
    @Args('data', { type: () => GenerateRegistrationDocumentsInputDTO })
    data: GenerateRegistrationDocumentsInputDTO
  ): Promise<GenerateRegistrationDocumentsOutputDTO> {
    return this.registrationService.generateRegistrationDocuments(data);
  }

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateParticipantApplication',
    description: 'Сгенерировать документ заявления о вступлении в кооператив.',
  })
  @Throttle(DOCUMENT_GENERATION_THROTTLE)
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Registration', 'generate:own', { owner: 'data.username' })
  async generateParticipantApplication(
    @Args('data', { type: () => ParticipantApplicationGenerateDocumentInputDTO })
    data: ParticipantApplicationGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options: GenerateDocumentOptionsInputDTO
  ): Promise<GeneratedDocumentDTO> {
    return this.registrationService.generateParticipantApplication(data, options);
  }

  @Mutation(() => GeneratedDocumentDTO, {
    name: 'generateParticipantApplicationDecision',
    description: 'Сгенерировать документ протокол решения собрания совета',
  })
  @Throttle(DOCUMENT_GENERATION_THROTTLE)
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DecisionDocument', 'generate')
  async generateParticipantApplicationDecision(
    @Args('data', { type: () => ParticipantApplicationDecisionGenerateDocumentInputDTO })
    data: ParticipantApplicationDecisionGenerateDocumentInputDTO,
    @Args('options', { type: () => GenerateDocumentOptionsInputDTO, nullable: true })
    options: GenerateDocumentOptionsInputDTO
  ): Promise<GeneratedDocumentDTO> {
    return this.registrationService.generateParticipantApplicationDecision(data, options);
  }

  @Mutation(() => AccountDTO, {
    name: 'registerParticipant',
    description:
      'Зарегистрировать заявление и подписанные положения, подготовив пакет документов к отправке в совет на голосование после поступления оплаты.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Registration', 'submit:own', { owner: 'data.username' })
  async registerParticipant(
    @Args('data', { type: () => RegisterParticipantInputDTO })
    data: RegisterParticipantInputDTO
  ): Promise<AccountDTO> {
    return this.registrationService.registerParticipant(data);
  }

  @Mutation(() => GatewayPaymentDTO, {
    name: 'createInitialPayment',
    description:
      'Создание объекта регистрационного платежа производится мутацией createInitialPayment. Выполнение мутации возвращает идентификатор платежа и данные для его совершения в зависимости от выбранного платежного провайдера.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Registration', 'pay:own', { owner: 'data.username' })
  async createInitialPayment(
    @Args('data', { type: () => CreateInitialPaymentInputDTO }) data: CreateInitialPaymentInputDTO
  ): Promise<GatewayPaymentDTO> {
    return await this.registrationService.createInitialPayment(data);
  }
}
