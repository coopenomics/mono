import { Module } from '@nestjs/common';
import { BranchService } from './services/branch.service';
import { BranchCardService } from './services/branch-card.service';
import { AppBranchCardPortService } from './services/app-branch-card-port.service';
import { BranchResolver } from './resolvers/branch.resolver';
import { BranchInteractor } from './use-cases/branch.interactor';
import { DocumentModule } from '~/application/document/document.module';
import { DocumentDomainModule } from '~/domain/document/document.module';
import { CoreRightsModule } from '../rights/core-rights.module';

@Module({
  imports: [CoreRightsModule, DocumentModule, DocumentDomainModule],
  controllers: [],
  providers: [BranchInteractor, BranchService, BranchResolver, BranchCardService, AppBranchCardPortService],
  exports: [BranchCardService, AppBranchCardPortService],
})
export class BranchModule {}
