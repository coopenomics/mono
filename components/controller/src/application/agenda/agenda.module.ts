import { Module } from '@nestjs/common';
import { AgendaResolver } from './resolvers/agenda.resolver';
import { AgendaDiscussionResolver } from './resolvers/agenda-discussion.resolver';
import { AgendaService } from './services/agenda.service';
import { AgendaDiscussionService } from './services/agenda-discussion.service';
import { AgendaDiscussionDigestService } from './services/agenda-discussion-digest.service';
import { AgendaInteractor } from './interactors/agenda.interactor';
import { AgendaDomainModule } from '~/domain/agenda/agenda-domain.module';
import { UserDomainModule } from '~/domain/user/user-domain.module';
import { UserInfrastructureModule } from '~/infrastructure/user/user-infrastructure.module';
import { AccountInfrastructureModule } from '~/infrastructure/account/account-infrastructure.module';
import { DocumentDomainModule } from '~/domain/document/document.module';
import { CoreRightsModule } from '../rights/core-rights.module';

@Module({
  imports: [
    CoreRightsModule,
    AgendaDomainModule,
    DocumentDomainModule,
    UserInfrastructureModule,
    UserDomainModule,
    AccountInfrastructureModule,
  ],
  controllers: [],
  providers: [
    AgendaInteractor,
    AgendaResolver,
    AgendaDiscussionResolver,
    AgendaService,
    AgendaDiscussionService,
    AgendaDiscussionDigestService,
  ],
  exports: [AgendaService, AgendaDiscussionService],
})
export class AgendaModule {}
