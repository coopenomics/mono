import { Inject, UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  CurrentUser,
  DomainError,
  EXTENSION_REPOSITORY,
  GqlJwtAuthGuard,
  PaginationInputDTO,
  RequireRight,
  RightsGuard,
  platformSettings,
  type ExtensionDomainRepository,
  type PaginationResult,
} from '@coopenomics/extension-kit';
import {
  PAYMENT_METHOD_PORT,
  type IPaymentMethodPort,
  type InnerBankTransferData,
} from '@coopenomics/innercoop';
import {
  isSberpollCredentialsConfigured,
  type SberpollCredentialsRecord,
  type SberpollSyncStateRecord,
  type SberpollUnmatchedTransactionRecord,
} from '../../domain/entities/sberpoll.records';
import { SberEnvironment } from '../../domain/enums/sberpoll.enums';
import { SberpollRepository } from '../../infrastructure/database/sberpoll.repository';
import {
  SberAuthService,
  getCertificateAlertLevel,
} from '../../infrastructure/sber/sber-auth.service';
import { SberStatementClient } from '../../infrastructure/sber/sber-statement.client';
import { sanitizeSberSecretText } from '../../infrastructure/sber/sber-mtls-http.client';
import {
  PaginatedSberpollUnmatchedDTO,
  SberpollCompleteOAuthInputDTO,
  SberpollConfigureCredentialsInputDTO,
  SberpollCreateOAuthUrlInputDTO,
  SberpollOAuthUrlDTO,
  SberpollResolveUnmatchedInputDTO,
  SberpollStatusDTO,
  SberpollSyncResultDTO,
  SberpollTestConnectionResultDTO,
  SberpollTriggerSyncInputDTO,
  SberpollUnmatchedFilterInputDTO,
  SberpollUnmatchedTransactionDTO,
  SberpollUploadCertificateInputDTO,
} from '../dto/sberpoll.dto';
import { SberStatementPollerService } from '../services/sber-statement-poller.service';

interface SberpollCallerUser {
  username: string;
}

function mapUnmatchedRecord(rec: SberpollUnmatchedTransactionRecord): SberpollUnmatchedTransactionDTO {
  return {
    id: rec.id,
    operationId: rec.operation_id,
    accountNumber: rec.account_number,
    transactionDate: new Date(rec.transaction_date),
    amount: Number(rec.amount),
    currency: rec.currency,
    payerInn: rec.payer_inn ?? null,
    payerName: rec.payer_name ?? null,
    paymentPurpose: rec.payment_purpose,
    extractedMarker: rec.extracted_marker ?? null,
    reasonCode: rec.reason_code,
    candidatePaymentId: rec.candidate_payment_id ?? null,
    status: rec.status,
    resolvedBy: rec.resolved_by ?? null,
    resolvedAt: rec.resolved_at ? new Date(rec.resolved_at) : null,
    createdAt: new Date(rec.created_at),
  };
}

@Resolver()
export class SberpollAdminResolver {
  constructor(
    private readonly repository: SberpollRepository,
    private readonly authService: SberAuthService,
    private readonly statementClient: SberStatementClient,
    private readonly pollerService: SberStatementPollerService,
    @Inject(PAYMENT_METHOD_PORT) private readonly paymentMethods: IPaymentMethodPort,
    @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository: ExtensionDomainRepository
  ) {}

  @Query(() => SberpollStatusDTO, {
    name: 'sberpollStatus',
    description: 'Получить статус подключения, срок действия сертификата и диагностику синхронизации Сбера',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', ['read', 'manage'])
  async sberpollStatus(): Promise<SberpollStatusDTO> {
    return this.buildStatusDto();
  }

  @Query(() => PaginatedSberpollUnmatchedDTO, {
    name: 'sberpollUnmatchedTransactions',
    description: 'Получить постраничный журнал несопоставленных входящих поступлений из выписки Сбера',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'read')
  async sberpollUnmatchedTransactions(
    @Args('filter', { type: () => SberpollUnmatchedFilterInputDTO, nullable: true })
    filter?: SberpollUnmatchedFilterInputDTO,
    @Args('options', { type: () => PaginationInputDTO, nullable: true })
    options?: PaginationInputDTO
  ): Promise<PaginationResult<SberpollUnmatchedTransactionDTO>> {
    const page = await this.repository.listUnmatched(filter, options);
    return {
      ...page,
      items: page.items.map(mapUnmatchedRecord),
    };
  }

  @Mutation(() => SberpollStatusDTO, {
    name: 'sberpollConfigureCredentials',
    description: 'Сохранить учётные данные подключения к выписке Сбера в зашифрованном виде',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'manage')
  async sberpollConfigureCredentials(
    @Args('data', { type: () => SberpollConfigureCredentialsInputDTO })
    data: SberpollConfigureCredentialsInputDTO
  ): Promise<SberpollStatusDTO> {
    const defaultEnv = await this.resolveConfiguredExtensionEnv();
    const saved = await this.authService.configureCredentials({
      ...data,
      env: data.env ?? defaultEnv,
    });
    this.pollerService.startScheduler(saved.poll_interval_minutes);
    return this.buildStatusDto();
  }

  @Mutation(() => SberpollStatusDTO, {
    name: 'sberpollUploadCertificate',
    description: 'Загрузить и проверить клиентский сертификат .p12 с сохранением в зашифрованном виде',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'manage')
  async sberpollUploadCertificate(
    @Args('data', { type: () => SberpollUploadCertificateInputDTO })
    data: SberpollUploadCertificateInputDTO
  ): Promise<SberpollStatusDTO> {
    await this.authService.uploadCertificate(data.p12Base64, data.passphrase);
    return this.buildStatusDto();
  }

  @Mutation(() => SberpollOAuthUrlDTO, {
    name: 'sberpollCreateOAuthUrl',
    description: 'Сформировать ссылку для входа через СберБизнес ID с правами только на чтение выписки',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'manage')
  async sberpollCreateOAuthUrl(
    @Args('data', { type: () => SberpollCreateOAuthUrlInputDTO })
    data: SberpollCreateOAuthUrlInputDTO
  ): Promise<SberpollOAuthUrlDTO> {
    return this.authService.createOAuthAuthorizeUrl(data.redirectUri);
  }

  @Mutation(() => SberpollStatusDTO, {
    name: 'sberpollCompleteOAuth',
    description: 'Завершить вход через СберБизнес ID: обменять код авторизации на токены доступа по mTLS',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'manage')
  async sberpollCompleteOAuth(
    @Args('data', { type: () => SberpollCompleteOAuthInputDTO })
    data: SberpollCompleteOAuthInputDTO
  ): Promise<SberpollStatusDTO> {
    const saved = await this.authService.completeOAuthAuthorization(data);
    this.pollerService.startScheduler(saved.poll_interval_minutes);
    return this.buildStatusDto();
  }

  @Mutation(() => SberpollTestConnectionResultDTO, {
    name: 'sberpollTestConnection',
    description: 'Проверить защищённое соединение, токен и доступность банковской выписки по счёту',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'manage')
  async sberpollTestConnection(): Promise<SberpollTestConnectionResultDTO> {
    try {
      return await this.statementClient.testConnection();
    } catch (err: unknown) {
      const creds = await this.repository.findCredentials(platformSettings().coopname);
      const errorCode = err instanceof DomainError ? err.code : 'SBERPOLL_CONNECTION_FAILED';
      const rawMessage = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        accountNumber: creds?.sber_account_number ?? '',
        transactionsSampleCount: 0,
        errorCode,
        message: sanitizeSberSecretText(rawMessage).slice(0, 240),
      };
    }
  }

  @Mutation(() => SberpollSyncResultDTO, {
    name: 'sberpollTriggerSync',
    description: 'Запустить внеочередную синхронизацию выписки (инкрементальную или за указанную дату)',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'sync')
  async sberpollTriggerSync(
    @Args('data', { type: () => SberpollTriggerSyncInputDTO, nullable: true })
    data?: SberpollTriggerSyncInputDTO
  ): Promise<SberpollSyncResultDTO> {
    return this.pollerService.triggerSync(data?.statementDate ?? null);
  }

  @Mutation(() => SberpollUnmatchedTransactionDTO, {
    name: 'sberpollResolveUnmatchedTransaction',
    description: 'Привязать несопоставленное банковское поступление к платежу или пометить как проигнорированное',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Sberpoll', 'resolve')
  async sberpollResolveUnmatchedTransaction(
    @CurrentUser() user: SberpollCallerUser,
    @Args('data', { type: () => SberpollResolveUnmatchedInputDTO })
    data: SberpollResolveUnmatchedInputDTO
  ): Promise<SberpollUnmatchedTransactionDTO> {
    const updated = await this.pollerService.resolveUnmatchedTransaction({
      id: data.id,
      action: data.action,
      paymentHash: data.paymentHash ?? null,
      resolvedBy: user.username,
    });
    return mapUnmatchedRecord(updated);
  }

  private async buildStatusDto(): Promise<SberpollStatusDTO> {
    const creds = await this.repository.findCredentials(platformSettings().coopname);
    const defaultEnv = await this.resolveConfiguredExtensionEnv();
    const accountNumber = creds?.sber_account_number || (await this.resolveDefaultBankAccountNumber());
    const syncState = creds?.sber_account_number
      ? await this.repository.findSyncState(creds.sber_account_number)
      : null;
    const openUnmatchedCount = await this.repository.countOpenUnmatched();
    const p12ExpiresAt = toDateOrNull(creds?.sber_p12_expires_at);

    return {
      ...extractCredentialFlags(creds),
      ...extractCredentialMeta(creds, defaultEnv, accountNumber, p12ExpiresAt),
      ...extractSyncDiagnostics(syncState),
      openUnmatchedCount,
    };
  }

  private async resolveConfiguredExtensionEnv(): Promise<SberEnvironment> {
    try {
      const ext = await this.extensionRepository.findByName('sberpoll');
      const raw = (ext?.config as Record<string, unknown> | undefined)?.sberEnv;
      if (raw === SberEnvironment.SANDBOX) return SberEnvironment.SANDBOX;
    } catch {
      // По умолчанию используем промышленный контур.
    }
    return SberEnvironment.PRODUCTION;
  }

  private async resolveDefaultBankAccountNumber(): Promise<string> {
    try {
      const method = await this.paymentMethods.get({
        username: platformSettings().coopname,
        method_type: 'bank_transfer',
        is_default: true,
      });
      const bank = method?.data as InnerBankTransferData | undefined;
      return typeof bank?.account_number === 'string' ? bank.account_number.trim() : '';
    } catch {
      return '';
    }
  }
}

function toDateOrNull(val?: Date | string | null): Date | null {
  return val ? new Date(val) : null;
}

function extractCredentialMeta(
  creds: SberpollCredentialsRecord | null,
  defaultEnv: SberEnvironment,
  accountNumber: string,
  p12ExpiresAt: Date | null
) {
  if (!creds) {
    return {
      env: defaultEnv,
      accountNumber,
      pollIntervalMinutes: 5,
      tokenScope: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      certificateSubjectCn: null,
      p12ExpiresAt,
      certificateAlertLevel: getCertificateAlertLevel(p12ExpiresAt),
      clientSecretRotatedAt: null,
    };
  }
  return {
    env: creds.sber_env,
    accountNumber,
    pollIntervalMinutes: creds.poll_interval_minutes,
    tokenScope: creds.sber_token_scope,
    accessTokenExpiresAt: toDateOrNull(creds.sber_access_token_expires_at),
    refreshTokenExpiresAt: toDateOrNull(creds.sber_refresh_token_expires_at),
    certificateSubjectCn: creds.sber_p12_subject_cn,
    p12ExpiresAt,
    certificateAlertLevel: getCertificateAlertLevel(p12ExpiresAt),
    clientSecretRotatedAt: toDateOrNull(creds.sber_client_secret_rotated_at),
  };
}

const EMPTY_SYNC_DIAGNOSTICS = {
  lastSuccessAt: null,
  lastFullReconcileDate: null,
  lastErrorCode: null,
  lastErrorAt: null,
  consecutiveFailures: 0,
  lastSyncMode: null,
  lastSyncStatementDate: null,
  lastSyncPagesFetched: 0,
  lastSyncTransactionsSeen: 0,
  lastSyncCreditProcessed: 0,
  lastSyncDebitSkipped: 0,
  lastSyncMatchedCount: 0,
  lastSyncUnmatchedCount: 0,
  lastSyncDuplicateCount: 0,
};

function extractSyncDiagnostics(syncState: SberpollSyncStateRecord | null) {
  if (!syncState) return EMPTY_SYNC_DIAGNOSTICS;
  return {
    lastSuccessAt: toDateOrNull(syncState.last_success_at),
    lastFullReconcileDate: syncState.last_full_reconcile_date,
    lastErrorCode: syncState.last_error_code,
    lastErrorAt: toDateOrNull(syncState.last_error_at),
    consecutiveFailures: syncState.consecutive_failures,
    lastSyncMode: syncState.last_sync_mode,
    lastSyncStatementDate: syncState.last_sync_statement_date,
    lastSyncPagesFetched: syncState.last_sync_pages_fetched,
    lastSyncTransactionsSeen: syncState.last_sync_transactions_seen,
    lastSyncCreditProcessed: syncState.last_sync_credit_processed,
    lastSyncDebitSkipped: syncState.last_sync_debit_skipped,
    lastSyncMatchedCount: syncState.last_sync_matched_count,
    lastSyncUnmatchedCount: syncState.last_sync_unmatched_count,
    lastSyncDuplicateCount: syncState.last_sync_duplicate_count,
  };
}

function extractCredentialFlags(creds: SberpollCredentialsRecord | null) {
  const hasClientId = Boolean(creds?.sber_client_id_enc);
  const hasClientSecret = Boolean(creds?.sber_client_secret_enc);
  const hasCertificate = Boolean(creds?.sber_p12_enc && creds?.sber_p12_passphrase_enc);
  const hasAccessToken = Boolean(creds?.sber_access_token_enc);
  const hasRefreshToken = Boolean(creds?.sber_refresh_token_enc);
  return {
    configured: isSberpollCredentialsConfigured(creds),
    hasClientId,
    hasClientSecret,
    hasCertificate,
    hasAccessToken,
    hasRefreshToken,
    hasExcessiveScopes: Boolean(creds?.sber_has_excessive_scopes),
  };
}
