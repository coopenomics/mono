# 99D-1 — Покрытие операций GraphQL технической документацией

Сформировано `components/docs/check_docs_refs.py`. Столбец «Страницы» — где операция упомянута макросами документации.

## Покрытие операций приложений

| Приложение | Покрыто | Всего |
| --- | --- | --- |
| `marketplace` | 200 | 223 |
| `blagorost` | 157 | 175 |
| `edubridge` | 102 | 104 |
| `ku` | 28 | 28 |
| `robot` | 8 | 8 |
| `chatcoop` | 27 | 27 |
| `cardcoop` | 5 | 5 |
| `greetings` | 0 | 14 |

## Не упомянутые операции приложений

### marketplace

- `marketplace.marketplaceAidStatementSignablePayload`
- `marketplace.marketplaceBranchInvolved`
- `marketplace.marketplaceCppStatus`
- `marketplace.marketplaceGetAvailabilityStats`
- `marketplace.marketplaceGetAvailableCategories`
- `marketplace.marketplaceGetAvailableCategoryTree`
- `marketplace.marketplaceGetBranchMovementParts`
- `marketplace.marketplaceGetCategoryRules`
- `marketplace.marketplaceGetPersonalEconomy`
- `marketplace.marketplaceListAids`
- `marketplace.marketplaceListConsolidatedRequests`
- `marketplace.marketplaceListCoopCategories`
- `marketplace.marketplaceListExpressPickupsByBraname`
- `marketplace.marketplaceListInventoryArchive`
- `marketplace.marketplaceListSupplierPickupOrders`
- `marketplace.marketplaceMyInvestAgreement`
- `marketplace.marketplaceOnsiteGatePending`
- `marketplace.marketplacePvzInitiatorsCount`
- `marketplace.marketplaceRemoveCooperativeLogo`
- `marketplace.marketplaceResolveContainerByCode`
- `marketplace.marketplaceSetReviewStatus`
- `marketplace.marketplaceUpdateCooperativeProfile`
- `marketplace.marketplaceUploadCooperativeLogo`

### blagorost

- `blagorost.capitalBadgeContributions`
- `blagorost.capitalBadgeProjectInvitations`
- `blagorost.capitalComponentVersioningMode`
- `blagorost.capitalCreateComponentVersion`
- `blagorost.capitalCreateDebt`
- `blagorost.capitalDebt`
- `blagorost.capitalDebts`
- `blagorost.capitalExpense`
- `blagorost.capitalExpenses`
- `blagorost.capitalGenerateComponentGenerationContract`
- `blagorost.capitalGenerateGetLoanDecision`
- `blagorost.capitalGenerateGetLoanStatement`
- `blagorost.capitalGenerateProjectGenerationContract`
- `blagorost.capitalGetComponentVersionStatus`
- `blagorost.capitalSetComponentVersion`
- `blagorost.capitalSetProjectArchived`
- `blagorost.capitalUpdateMeasure`
- `blagorost.capitalVerifyRepositoryReleaseVersion`

### edubridge

- `edubridge.edubridgeAssignments`
- `edubridge.edubridgeRidStatement`

### greetings

- `greetings.greetingsCalendar`
- `greetings.greetingsDeleteTemplate`
- `greetings.greetingsJournal`
- `greetings.greetingsMailings`
- `greetings.greetingsPreview`
- `greetings.greetingsSaveTemplate`
- `greetings.greetingsSendTest`
- `greetings.greetingsSetSendHour`
- `greetings.greetingsSetTemplateStatus`
- `greetings.greetingsSettings`
- `greetings.greetingsTemplate`
- `greetings.greetingsTemplates`
- `greetings.greetingsUpcoming`
- `greetings.greetingsVariables`

## Не упомянутые запросы

- `Query.agreementTemplates`
- `Query.agreements`
- `Query.aiAssistantAccess`
- `Query.aiAssistantAdminConfig`
- `Query.aiAssistantAdminUserMessages`
- `Query.aiAssistantAnalytics`
- `Query.aiAssistantListModels`
- `Query.aiAssistantMessages`
- `Query.aiAssistantSessions`
- `Query.aiAssistantUserMemories`
- `Query.appsCatalogPackageAbout`
- `Query.appsCatalogPendingModerations`
- `Query.appsCatalogPublicUrl`
- `Query.appsPackagePricing`
- `Query.appsPublishers`
- `Query.auditDocumentReproducibility`
- `Query.catalogAppRights`
- `Query.catalogAppSettings`
- `Query.cooperativeAgreements`
- `Query.cooperativePrograms`
- `Query.documentApprovalsSeedPlan`
- `Query.documentTemplateBlank`
- `Query.documentTemplates`
- `Query.documentTemplatesAttention`
- `Query.expenseFilesByProposal`
- `Query.expenseProposalsByMember`
- `Query.expenseRequisitesByProposal`
- `Query.getBillingSummary`
- `Query.getCurrentInstance`
- `Query.getInboxNotifications`
- `Query.getLedger`
- `Query.getLedgerHistory`
- `Query.getMyCertificate`
- `Query.getMyPendingPayouts`
- `Query.getMyWalletMovements`
- `Query.getNodeSyncState`
- `Query.getParticipantLoginSecurity`
- `Query.getPowersOfAttorney`
- `Query.getProviderSubscriptionById`
- `Query.getPublicProvision`
- `Query.getRecoveryStrategy`
- `Query.getRegistrationAgreements`
- `Query.getReportPreview`
- `Query.getUnreadNotificationsCount`
- `Query.getUserWallets`
- `Query.getUserWebPushSubscriptions`
- `Query.getWebPushSubscriptionStats`
- `Query.inviteRecipient`
- `Query.myPublisherPackages`
- `Query.myPublisherTokens`
- `Query.participantIdentityForVerification`
- `Query.process`
- `Query.processContent`
- `Query.processes`
- `Query.reportsSubjects`
- `Query.verificationReviewPhotos`
- `Query.verificationReviews`

## Не упомянутые мутации

- `Mutation.addAppsPublisher`
- `Mutation.addBranchWhitelist`
- `Mutation.aiAssistantConfirmAction`
- `Mutation.aiAssistantCreateSession`
- `Mutation.aiAssistantDeleteSession`
- `Mutation.aiAssistantDeleteUserMemory`
- `Mutation.aiAssistantInvokeMention`
- `Mutation.aiAssistantSendMessage`
- `Mutation.aiAssistantTestConnection`
- `Mutation.aiAssistantTranscribeVoice`
- `Mutation.aiAssistantUpdateConfig`
- `Mutation.applyDocumentApprovalsSeed`
- `Mutation.approveModeration`
- `Mutation.approveVerification`
- `Mutation.authorizeForceRecovery`
- `Mutation.billingConvert`
- `Mutation.billingPay`
- `Mutation.confirmAgreement`
- `Mutation.createWebPushSubscription`
- `Mutation.createWithdraw`
- `Mutation.deactivateWebPushSubscriptionById`
- `Mutation.declineAgreement`
- `Mutation.deleteAccount`
- `Mutation.deleteBranchWhitelist`
- `Mutation.generateBillingConversionStatement`
- `Mutation.generateBranchEstablishmentDecision`
- `Mutation.generateDocument`
- `Mutation.grantCatalogAppRights`
- `Mutation.issueMyPublisherToken`
- `Mutation.markAllNotificationsRead`
- `Mutation.markNotificationRead`
- `Mutation.payExpenseItem`
- `Mutation.proposeDocumentApproval`
- `Mutation.publishPackage`
- `Mutation.publishRelease`
- `Mutation.rejectModeration`
- `Mutation.rejectVerification`
- `Mutation.removeAppsPublisher`
- `Mutation.removeAvatar`
- `Mutation.reportNotMe`
- `Mutation.requestCooperativeEndorsement`
- `Mutation.requestForceRecoveryConsent`
- `Mutation.requestTankTopup`
- `Mutation.resetParticipantTwoFactor`
- `Mutation.revokeMyPublisherToken`
- `Mutation.revokeParticipantKey`
- `Mutation.saveCatalogAppSettings`
- `Mutation.saveMyPassport`
- `Mutation.sendAgreement`
- `Mutation.setAppsPackagePricing`
- `Mutation.setBranchPrivate`
- `Mutation.setCatalogAppRightsAutoAccept`
- `Mutation.setRecoveryStrategy`
- `Mutation.unverifyParticipant`
- `Mutation.updateCatalogApp`
- `Mutation.uploadAvatar`
- `Mutation.verifyEmail`
- `Mutation.verifyParticipantOnsite`
- `Mutation.walmoveWallets`

## Таблица операций

| Операция | Страницы |
| --- | --- |
| `Query.agreementTemplates` | — |
| `Query.agreements` | — |
| `Query.aiAssistantAccess` | — |
| `Query.aiAssistantAdminConfig` | — |
| `Query.aiAssistantAdminUserMessages` | — |
| `Query.aiAssistantAnalytics` | — |
| `Query.aiAssistantListModels` | — |
| `Query.aiAssistantMessages` | — |
| `Query.aiAssistantSessions` | — |
| `Query.aiAssistantUserMemories` | — |
| `Query.appsCatalogPackageAbout` | — |
| `Query.appsCatalogPendingModerations` | — |
| `Query.appsCatalogPublicUrl` | — |
| `Query.appsCatalogRemotePackages` | components/docs/docs/new/chairman/app-store.md |
| `Query.appsNodeBilling` | components/docs/docs/new/chairman/app-store.md |
| `Query.appsPackagePricing` | — |
| `Query.appsPublishers` | — |
| `Query.auditDocumentReproducibility` | — |
| `Query.buildInitialReportEdits` | components/docs/docs/new/buh/forms.md |
| `Query.candidates` | components/docs/docs/new/council/participants.md |
| `Query.catalogAppRights` | — |
| `Query.catalogAppSettings` | — |
| `Query.chairmanApproval` | components/docs/docs/new/chairman/approval-requests.md |
| `Query.chairmanApprovals` | components/docs/docs/new/chairman/approval-requests.md |
| `Query.checkExpenseCounterpartyRequisites` | components/docs/docs/new/expenses/counterparties.md |
| `Query.checkReportReadiness` | components/docs/docs/new/buh/forms.md |
| `Query.cooperativeAgreements` | — |
| `Query.cooperativePrograms` | — |
| `Query.documentApprovalsSeedPlan` | — |
| `Query.documentTemplateBlank` | — |
| `Query.documentTemplates` | — |
| `Query.documentTemplatesAttention` | — |
| `Query.expenseAdvancesByCooperative` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/cashier/council-view.md, components/docs/docs/new/cashier/index.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/index.md |
| `Query.expenseCounterparties` | components/docs/docs/new/expenses/counterparties.md |
| `Query.expenseCounterpartyForm` | components/docs/docs/new/expenses/counterparties.md |
| `Query.expenseFile` | components/docs/docs/new/expenses/advances.md |
| `Query.expenseFilesByItem` | components/docs/docs/new/cashier/payments.md, components/docs/docs/new/expenses/advances.md |
| `Query.expenseFilesByProposal` | — |
| `Query.expensePlanSchedule` | components/docs/docs/new/expenses/index.md, components/docs/docs/new/marketplace/branch-chairman/expense-plans.md |
| `Query.expenseProposal` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/expenses/close.md, components/docs/docs/new/expenses/registry.md |
| `Query.expenseProposalsByCooperative` | components/docs/docs/new/cashier/council-view.md, components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/cashier/index.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/index.md, components/docs/docs/new/expenses/registry.md |
| `Query.expenseProposalsByMember` | — |
| `Query.expenseRequisitesByProposal` | — |
| `Query.getAccount` | components/docs/docs/new/accounts/index.md, components/docs/docs/new/installation/dev/graphql.md, components/docs/docs/new/installation/dev/sdk.md, components/docs/docs/new/participant/profile.md, components/docs/docs/new/participant/wallet.md, components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Query.getAccounts` | components/docs/docs/new/accounts/index.md, components/docs/docs/new/council/participants.md |
| `Query.getActions` | components/docs/docs/new/blockchain/index.md, components/docs/docs/new/blockchain/roles.md, components/docs/docs/new/contracts/index.md |
| `Query.getAddressLookupCountries` | components/docs/docs/new/dadata/index.md |
| `Query.getAgenda` | components/docs/docs/new/council/agenda.md, components/docs/docs/new/council/meetings.md, components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/registration/accept.md |
| `Query.getAssignableRoles` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getAvailableReports` | components/docs/docs/new/buh/forms.md, components/docs/docs/new/buh/index.md |
| `Query.getBillingSummary` | — |
| `Query.getBranches` | components/docs/docs/new/chairman/cooperative-branches.md, components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Query.getCandidateIntake` | components/docs/docs/new/council/participants.md, components/docs/docs/new/registration/accept.md |
| `Query.getCapabilitySets` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getChairmanOnboardingState` | components/docs/docs/new/chairman/onboarding.md |
| `Query.getCoopPrices` | components/docs/docs/new/council/cooperatives.md |
| `Query.getCooperativeCharter` | components/docs/docs/new/chairman/cooperative-params.md |
| `Query.getCooperativePayments` | components/docs/docs/new/connection/dashboard.md, components/docs/docs/new/council/cooperatives.md |
| `Query.getCooperativesRegistry` | components/docs/docs/new/council/cooperatives.md, components/docs/docs/new/marketplace/chairman/ecosystem.md |
| `Query.getCurrentInstance` | — |
| `Query.getCurrentTableStates` | components/docs/docs/new/blockchain/index.md, components/docs/docs/new/blockchain/roles.md, components/docs/docs/new/contracts/index.md |
| `Query.getDeltas` | components/docs/docs/new/blockchain/index.md, components/docs/docs/new/contracts/index.md |
| `Query.getDesktop` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/chairman/start-pages.md |
| `Query.getDocuments` | components/docs/docs/new/chairman/agenda-presets.md, components/docs/docs/new/council/agenda.md, components/docs/docs/new/council/documents.md, components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/participant/documents.md, components/docs/docs/new/registration/accept.md |
| `Query.getExtensionLogs` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/resources/log.md |
| `Query.getExtensionOnboardingState` | components/docs/docs/new/chairman/onboarding.md |
| `Query.getExtensions` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/chatcoop/install.md, components/docs/docs/new/edubridge/admin/install.md, components/docs/docs/new/ku/admin/install.md, components/docs/docs/new/marketplace/chairman/dashboard.md, components/docs/docs/new/marketplace/connection/install-market.md, components/docs/docs/new/resources/log.md, components/docs/docs/new/resources/monitor.md, components/docs/docs/new/resources/quotas.md, components/docs/docs/new/resources/settings.md, components/docs/docs/new/robot/admin/install.md |
| `Query.getInboxNotifications` | — |
| `Query.getInstallationStatus` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md |
| `Query.getLedger` | — |
| `Query.getLedger2Accounts` | components/docs/docs/new/buh/accounts.md, components/docs/docs/new/buh/index.md |
| `Query.getLedger2History` | components/docs/docs/new/buh/operations.md |
| `Query.getLedger2Postings` | components/docs/docs/new/buh/postings.md |
| `Query.getLedger2Wallets` | components/docs/docs/new/buh/wallets-coop.md, components/docs/docs/new/resources/quotas.md |
| `Query.getLedgerHistory` | — |
| `Query.getLoginFactors` | components/docs/docs/new/participant/settings.md |
| `Query.getMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Query.getMeets` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Query.getMyAccess` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getMyCertificate` | — |
| `Query.getMyPendingPayouts` | — |
| `Query.getMyWalletMovements` | — |
| `Query.getNodeSyncState` | — |
| `Query.getNotification` | components/docs/docs/new/chairman/notifications-journal.md |
| `Query.getNotifications` | components/docs/docs/new/chairman/notifications-journal.md |
| `Query.getOrganizationLookupCountries` | components/docs/docs/new/dadata/index.md |
| `Query.getParticipantCapabilitySets` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getParticipantLoginSecurity` | — |
| `Query.getPaymentMethods` | components/docs/docs/new/participant/requisites.md |
| `Query.getPayments` | components/docs/docs/new/cashier/council-view.md, components/docs/docs/new/cashier/index.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/payments.md, components/docs/docs/new/edubridge/admin/payments.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/participant/payments.md, components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/registration/accept.md |
| `Query.getPowersOfAttorney` | — |
| `Query.getProgramWallet` | components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/participant/wallet.md |
| `Query.getProgramWallets` | components/docs/docs/new/participant/wallet.md |
| `Query.getProviderApps` | components/docs/docs/new/chairman/payment-provider.md, components/docs/docs/new/connection/index.md |
| `Query.getProviderConnectionCatalog` | components/docs/docs/new/connection/dashboard.md, components/docs/docs/new/connection/index.md, components/docs/docs/new/council/cooperatives.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/marketplace/chairman/ecosystem.md |
| `Query.getProviderSubscriptionById` | — |
| `Query.getProviderSubscriptions` | components/docs/docs/new/connection/dashboard.md |
| `Query.getPublicProvision` | — |
| `Query.getRecoveryStrategy` | — |
| `Query.getRegistrationAgreements` | — |
| `Query.getRegistrationConfig` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Query.getReport` | components/docs/docs/new/buh/archive.md, components/docs/docs/new/buh/forms.md |
| `Query.getReportCalendar` | components/docs/docs/new/buh/calendar.md |
| `Query.getReportDraft` | components/docs/docs/new/buh/forms.md |
| `Query.getReportHistory` | components/docs/docs/new/buh/archive.md, components/docs/docs/new/buh/forms.md |
| `Query.getReportPreview` | — |
| `Query.getReportRequisites` | components/docs/docs/new/buh/settings.md |
| `Query.getSessions` | components/docs/docs/new/participant/settings.md |
| `Query.getSystemInfo` | components/docs/docs/new/chairman/board-members.md, components/docs/docs/new/chairman/cooperative-contacts.md, components/docs/docs/new/chairman/cooperative-params.md, components/docs/docs/new/chairman/payment-provider.md, components/docs/docs/new/chairman/start-pages.md, components/docs/docs/new/marketplace/chairman/dashboard.md, components/docs/docs/new/marketplace/connection/coop-accept-cpp.md, components/docs/docs/new/participant/contacts.md |
| `Query.getUnreadNotificationsCount` | — |
| `Query.getUserWallets` | — |
| `Query.getUserWebPushSubscriptions` | — |
| `Query.getWebPushSubscriptionStats` | — |
| `Query.getWithheldTaxPayments` | components/docs/docs/new/buh/ndfl.md |
| `Query.getWithheldTaxState` | components/docs/docs/new/buh/ndfl.md |
| `Query.globalSearch` | components/docs/docs/new/navigator/index.md |
| `Query.inviteRecipient` | — |
| `Query.isEmailRegistered` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Query.listExpensePlans` | components/docs/docs/new/expenses/index.md, components/docs/docs/new/marketplace/branch-chairman/expense-plans.md |
| `Query.listReportDrafts` | components/docs/docs/new/buh/forms.md |
| `Query.lookupEntrepreneur` | components/docs/docs/new/dadata/index.md |
| `Query.lookupOrganization` | components/docs/docs/new/dadata/index.md |
| `Query.membershipExit` | components/docs/docs/new/participant/settings.md |
| `Query.membershipExitReturnPreview` | components/docs/docs/new/participant/settings.md |
| `Query.myPublisherPackages` | — |
| `Query.myPublisherTokens` | — |
| `Query.participantIdentityForVerification` | — |
| `Query.paymentFile` | components/docs/docs/new/cashier/payments.md |
| `Query.paymentProofs` | components/docs/docs/new/cashier/payments.md |
| `Query.process` | — |
| `Query.processContent` | — |
| `Query.processes` | — |
| `Query.reportsFundHistory` | components/docs/docs/new/buh/funds.md |
| `Query.reportsFunds` | components/docs/docs/new/buh/funds.md |
| `Query.reportsLedgerAccounts` | components/docs/docs/new/buh/accounts.md |
| `Query.reportsLedgerHistory` | components/docs/docs/new/buh/operations.md |
| `Query.reportsLedgerPostings` | components/docs/docs/new/buh/postings.md |
| `Query.reportsLedgerWallets` | components/docs/docs/new/buh/wallets-coop.md |
| `Query.reportsParticipantWallets` | components/docs/docs/new/buh/wallets-participants.md |
| `Query.reportsParticipants` | components/docs/docs/new/buh/wallets-participants.md |
| `Query.reportsProcess` | components/docs/docs/new/buh/processes.md |
| `Query.reportsProcessContent` | components/docs/docs/new/buh/processes.md |
| `Query.reportsProcesses` | components/docs/docs/new/buh/processes.md |
| `Query.reportsSubjects` | — |
| `Query.searchDocuments` | components/docs/docs/new/council/documents.md, components/docs/docs/new/navigator/index.md, components/docs/docs/new/participant/documents.md |
| `Query.searchPrivateAccounts` | components/docs/docs/new/accounts/index.md, components/docs/docs/new/council/participants.md, components/docs/docs/new/navigator/index.md |
| `Query.suggestAddress` | components/docs/docs/new/dadata/index.md |
| `Query.validateReportEdits` | components/docs/docs/new/buh/forms.md |
| `Query.verificationReviewPhotos` | — |
| `Query.verificationReviews` | — |
| `Mutation.activateTwoFactor` | components/docs/docs/new/participant/settings.md |
| `Mutation.addAppsPublisher` | — |
| `Mutation.addBranchWhitelist` | — |
| `Mutation.addParticipant` | components/docs/docs/new/council/participants.md, components/docs/docs/new/registration/accept.md |
| `Mutation.addPaymentMethod` | components/docs/docs/new/participant/requisites.md |
| `Mutation.addTrustedAccount` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.aiAssistantConfirmAction` | — |
| `Mutation.aiAssistantCreateSession` | — |
| `Mutation.aiAssistantDeleteSession` | — |
| `Mutation.aiAssistantDeleteUserMemory` | — |
| `Mutation.aiAssistantInvokeMention` | — |
| `Mutation.aiAssistantSendMessage` | — |
| `Mutation.aiAssistantTestConnection` | — |
| `Mutation.aiAssistantTranscribeVoice` | — |
| `Mutation.aiAssistantUpdateConfig` | — |
| `Mutation.applyDocumentApprovalsSeed` | — |
| `Mutation.approveModeration` | — |
| `Mutation.approveVerification` | — |
| `Mutation.archiveExpenseCounterparty` | components/docs/docs/new/expenses/counterparties.md |
| `Mutation.assignCapabilitySet` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.assignRole` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.authorizeDecision` | components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/registration/accept.md |
| `Mutation.authorizeForceRecovery` | — |
| `Mutation.billingConvert` | — |
| `Mutation.billingPay` | — |
| `Mutation.cancelMembershipExit` | components/docs/docs/new/participant/settings.md |
| `Mutation.chairmanConfirmApprove` | components/docs/docs/new/chairman/approval-requests.md |
| `Mutation.chairmanDeclineApprove` | components/docs/docs/new/chairman/approval-requests.md |
| `Mutation.changeProviderHostingPlan` | components/docs/docs/new/connection/dashboard.md |
| `Mutation.changeProviderTariff` | components/docs/docs/new/connection/dashboard.md |
| `Mutation.completeChairmanAgendaStep` | components/docs/docs/new/chairman/onboarding.md |
| `Mutation.completeChairmanGeneralMeetStep` | components/docs/docs/new/chairman/onboarding.md |
| `Mutation.completeCooperativeOnboarding` | components/docs/docs/new/chairman/onboarding.md |
| `Mutation.completeExtensionOnboardingStep` | components/docs/docs/new/chairman/onboarding.md |
| `Mutation.confirmAgreement` | — |
| `Mutation.confirmEmailVerification` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.confirmMembershipExit` | components/docs/docs/new/participant/settings.md |
| `Mutation.createAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md |
| `Mutation.createBranch` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.createDepositPayment` | components/docs/docs/new/council/payments.md, components/docs/docs/new/installation/dev/graphql.md, components/docs/docs/new/installation/dev/sdk.md, components/docs/docs/new/participant/payments.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/participant/wallet.md |
| `Mutation.createExpenseCounterparty` | components/docs/docs/new/expenses/counterparties.md |
| `Mutation.createExpensePlan` | components/docs/docs/new/expenses/index.md, components/docs/docs/new/marketplace/branch-chairman/expense-plans.md |
| `Mutation.createExpenseProposal` | components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/index.md, components/docs/docs/new/expenses/registry.md |
| `Mutation.createInitialPayment` | components/docs/docs/new/council/participants.md, components/docs/docs/new/council/payments.md, components/docs/docs/new/participant/payments.md, components/docs/docs/new/participant/wallet.md, components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.createMembershipExit` | components/docs/docs/new/participant/settings.md |
| `Mutation.createProjectOfFreeDecision` | components/docs/docs/new/chairman/agenda-presets.md, components/docs/docs/new/council/agenda.md |
| `Mutation.createWebPushSubscription` | — |
| `Mutation.createWithdraw` | — |
| `Mutation.deactivateWebPushSubscriptionById` | — |
| `Mutation.declineAgreement` | — |
| `Mutation.declineDecision` | components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/registration/accept.md |
| `Mutation.deleteAccount` | — |
| `Mutation.deleteBranch` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.deleteBranchWhitelist` | — |
| `Mutation.deleteExpenseCounterparty` | components/docs/docs/new/expenses/counterparties.md |
| `Mutation.deleteExpensePlan` | components/docs/docs/new/marketplace/branch-chairman/expense-plans.md |
| `Mutation.deletePaymentMethod` | components/docs/docs/new/participant/requisites.md |
| `Mutation.deleteReportDraft` | components/docs/docs/new/buh/forms.md |
| `Mutation.deleteTrustedAccount` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.disableTwoFactor` | components/docs/docs/new/participant/settings.md |
| `Mutation.editBranch` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.enrollTwoFactor` | components/docs/docs/new/participant/settings.md |
| `Mutation.generateAnnualGeneralMeetAgendaDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateAnnualGeneralMeetDecisionDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateAnnualGeneralMeetNotificationDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateBallotForAnnualGeneralMeetDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateBillingConversionStatement` | — |
| `Mutation.generateBranchEstablishmentDecision` | — |
| `Mutation.generateDocument` | — |
| `Mutation.generateExpenseProposalDecisionDocument` | components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/registry.md |
| `Mutation.generateExpenseProposalStatementDocument` | components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/registry.md |
| `Mutation.generateFreeDecision` | components/docs/docs/new/chairman/agenda-presets.md, components/docs/docs/new/council/agenda.md, components/docs/docs/new/factory/index.md |
| `Mutation.generateMembershipExitApplication` | components/docs/docs/new/participant/settings.md |
| `Mutation.generateMembershipExitDecision` | components/docs/docs/new/participant/settings.md |
| `Mutation.generateParticipantApplication` | components/docs/docs/new/council/participants.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.generateParticipantApplicationDecision` | components/docs/docs/new/factory/index.md, components/docs/docs/new/registration/accept.md |
| `Mutation.generatePrivacyAgreement` | components/docs/docs/new/factory/index.md |
| `Mutation.generateProgramAgreementsAnnulment` | components/docs/docs/new/participant/settings.md |
| `Mutation.generateProjectOfFreeDecision` | components/docs/docs/new/chairman/agenda-presets.md, components/docs/docs/new/council/agenda.md, components/docs/docs/new/factory/index.md |
| `Mutation.generateRegistrationDocuments` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.generateReportFromEdits` | components/docs/docs/new/buh/forms.md |
| `Mutation.generateReturnByMoneyDecisionDocument` | components/docs/docs/new/factory/index.md, components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet.md |
| `Mutation.generateReturnByMoneyStatementDocument` | components/docs/docs/new/factory/index.md, components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet.md |
| `Mutation.generateSelectBranchDocument` | components/docs/docs/new/chairman/cooperative-branches.md, components/docs/docs/new/factory/index.md |
| `Mutation.generateSignatureAgreement` | components/docs/docs/new/factory/index.md |
| `Mutation.generateSovietDecisionOnAnnualMeetDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateUserAgreement` | components/docs/docs/new/factory/index.md |
| `Mutation.generateWalletAgreement` | components/docs/docs/new/factory/index.md |
| `Mutation.grantCatalogAppRights` | — |
| `Mutation.initSystem` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.installExtension` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/chatcoop/install.md, components/docs/docs/new/edubridge/admin/install.md, components/docs/docs/new/ku/admin/install.md, components/docs/docs/new/marketplace/connection/install-market.md, components/docs/docs/new/robot/admin/install.md |
| `Mutation.installSystem` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.issueMyPublisherToken` | — |
| `Mutation.login` | components/docs/docs/new/installation/dev/auth.md |
| `Mutation.logout` | components/docs/docs/new/installation/dev/auth.md |
| `Mutation.markAllNotificationsRead` | — |
| `Mutation.markNotificationRead` | — |
| `Mutation.markReportPeriod` | components/docs/docs/new/buh/calendar.md |
| `Mutation.notifyOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.overspendExpenseItem` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/expenses/close.md |
| `Mutation.payExpenseItem` | — |
| `Mutation.payWithheldTax` | components/docs/docs/new/buh/ndfl.md |
| `Mutation.proposeDocumentApproval` | — |
| `Mutation.publishPackage` | — |
| `Mutation.publishProjectOfFreeDecision` | components/docs/docs/new/chairman/agenda-presets.md, components/docs/docs/new/council/agenda.md |
| `Mutation.publishRelease` | — |
| `Mutation.refresh` | components/docs/docs/new/installation/dev/auth.md |
| `Mutation.registerAccount` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.registerParticipant` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.rejectModeration` | — |
| `Mutation.rejectVerification` | — |
| `Mutation.removeAppsPublisher` | — |
| `Mutation.removeAvatar` | — |
| `Mutation.removeCoopPrice` | components/docs/docs/new/council/cooperatives.md |
| `Mutation.reportExpenseItem` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/expenses/close.md |
| `Mutation.reportNotMe` | — |
| `Mutation.reportsEditFund` | components/docs/docs/new/buh/funds.md |
| `Mutation.requestCooperativeEndorsement` | — |
| `Mutation.requestEmailVerification` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.requestForceRecoveryConsent` | — |
| `Mutation.requestTankTopup` | — |
| `Mutation.resendNotification` | components/docs/docs/new/chairman/notifications-journal.md |
| `Mutation.resetKey` | components/docs/docs/new/installation/dev/init.md |
| `Mutation.resetParticipantTwoFactor` | — |
| `Mutation.resetRegistration` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.restartAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.returnExpenseItem` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/expenses/close.md |
| `Mutation.revokeAllSessions` | components/docs/docs/new/participant/settings.md |
| `Mutation.revokeCapabilitySet` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.revokeMyPublisherToken` | — |
| `Mutation.revokeParticipantKey` | — |
| `Mutation.revokeRole` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.revokeSession` | components/docs/docs/new/participant/settings.md |
| `Mutation.saveCatalogAppSettings` | — |
| `Mutation.saveMyPassport` | — |
| `Mutation.saveReportDraft` | components/docs/docs/new/buh/forms.md |
| `Mutation.selectBranch` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.selectProviderTariff` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md |
| `Mutation.sendAgreement` | — |
| `Mutation.setAppsPackagePricing` | — |
| `Mutation.setBranchPrivate` | — |
| `Mutation.setCatalogAppEnabled` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.setCatalogAppRightsAutoAccept` | — |
| `Mutation.setCoopPrice` | components/docs/docs/new/council/cooperatives.md |
| `Mutation.setLoginFactors` | components/docs/docs/new/participant/settings.md |
| `Mutation.setPaymentStatus` | components/docs/docs/new/cashier/index.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/payments.md, components/docs/docs/new/edubridge/admin/payments.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/participant/payments.md, components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/participant/wallet.md, components/docs/docs/new/registration/accept.md |
| `Mutation.setRecoveryStrategy` | — |
| `Mutation.setWif` | components/docs/docs/new/chairman/cooperative-key.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.signByPresiderOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.signBySecretaryOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.startInstall` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md |
| `Mutation.startResetKey` | components/docs/docs/new/installation/dev/init.md |
| `Mutation.submitExpenseReport` | components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/close.md |
| `Mutation.subscribePackage` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.triggerNotificationWorkflow` | components/docs/docs/new/chairman/notifications-journal.md |
| `Mutation.uninstallExtension` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.unsubscribePackage` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.unverifyParticipant` | — |
| `Mutation.updateAccount` | components/docs/docs/new/council/participants.md, components/docs/docs/new/participant/profile.md |
| `Mutation.updateBankAccount` | components/docs/docs/new/participant/requisites.md |
| `Mutation.updateCatalogApp` | — |
| `Mutation.updateExpenseCounterparty` | components/docs/docs/new/expenses/counterparties.md |
| `Mutation.updateExtension` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/edubridge/admin/install.md, components/docs/docs/new/marketplace/connection/install-market.md, components/docs/docs/new/resources/log.md, components/docs/docs/new/resources/monitor.md, components/docs/docs/new/resources/quotas.md, components/docs/docs/new/resources/settings.md, components/docs/docs/new/robot/admin/install.md |
| `Mutation.updateReportRequisites` | components/docs/docs/new/buh/settings.md |
| `Mutation.updateSettings` | components/docs/docs/new/chairman/payment-provider.md, components/docs/docs/new/chairman/start-pages.md |
| `Mutation.updateSystem` | components/docs/docs/new/chairman/cooperative-params.md |
| `Mutation.uploadAvatar` | — |
| `Mutation.uploadCooperativeCharter` | components/docs/docs/new/chairman/cooperative-params.md |
| `Mutation.uploadExpenseFile` | components/docs/docs/new/cashier/payments.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/cashier.md |
| `Mutation.uploadPaymentProof` | components/docs/docs/new/cashier/payments.md |
| `Mutation.verifyEmail` | — |
| `Mutation.verifyParticipantOnsite` | — |
| `Mutation.voteOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.walmoveWallets` | — |
