import { Module } from '@nestjs/common';
import { RedisModule } from '~/infrastructure/redis/redis.module';
import { AuthV2Module } from '~/application/auth-v2/auth-v2.module';
import { NotificationCenterModule } from '~/application/notification-center/notification-center.module';
import { UserDomainModule } from '~/domain/user/user-domain.module';
import { Ledger2Module } from '~/application/ledger2/ledger2.module';
import { CoreRightsModule } from '~/application/rights/core-rights.module';
import { DataExportJobKyselyRepository } from './repositories/data-export-job.kysely-repository';
import { DataExportChallengeService } from './services/data-export-challenge.service';
import { DataExportArtifactStoreService } from './services/data-export-artifact-store.service';
import { DataExportArchiveBuilderService } from './services/data-export-archive-builder.service';
import { DataExportWorkerService } from './services/data-export-worker.service';
import { DataExportService } from './services/data-export.service';
import { ParticipantsExporter } from './services/exporters/participants.exporter';
import { DocumentsExporter } from './services/exporters/documents.exporter';
import { PaymentsExporter } from './services/exporters/payments.exporter';
import { MeetsExporter } from './services/exporters/meets.exporter';
import { ExpensesExporter } from './services/exporters/expenses.exporter';
import { LedgerExporter } from './services/exporters/ledger.exporter';
import { PowersAndBranchesExporter } from './services/exporters/powers-and-branches.exporter';
import { DataExportResolver } from './resolvers/data-export.resolver';
import { DataExportDownloadController } from './controllers/data-export-download.controller';

@Module({
  imports: [
    RedisModule,
    AuthV2Module,
    NotificationCenterModule,
    UserDomainModule,
    Ledger2Module,
    CoreRightsModule,
  ],
  controllers: [DataExportDownloadController],
  providers: [
    DataExportJobKyselyRepository,
    DataExportChallengeService,
    DataExportArtifactStoreService,
    ParticipantsExporter,
    DocumentsExporter,
    PaymentsExporter,
    MeetsExporter,
    ExpensesExporter,
    LedgerExporter,
    PowersAndBranchesExporter,
    DataExportArchiveBuilderService,
    DataExportWorkerService,
    DataExportService,
    DataExportResolver,
  ],
  exports: [DataExportService],
})
export class DataExportModule {}
