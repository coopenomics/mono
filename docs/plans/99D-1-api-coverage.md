# 99D-1 — Покрытие операций GraphQL технической документацией

Сформировано `components/docs/check_docs_refs.py`. Столбец «Страницы» — где операция упомянута макросами документации.

## Покрытие операций приложений

| Приложение | Покрыто | Всего |
| --- | --- | --- |
| `marketplace` | 200 | 223 |
| `blagorost` | 157 | 169 |
| `edubridge` | 102 | 104 |
| `ku` | 26 | 28 |
| `robot` | 8 | 8 |
| `chatcoop` | 22 | 27 |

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
- `blagorost.capitalCreateDebt`
- `blagorost.capitalDebt`
- `blagorost.capitalDebts`
- `blagorost.capitalExpense`
- `blagorost.capitalExpenses`
- `blagorost.capitalGenerateComponentGenerationContract`
- `blagorost.capitalGenerateGetLoanDecision`
- `blagorost.capitalGenerateGetLoanStatement`
- `blagorost.capitalGenerateProjectGenerationContract`
- `blagorost.capitalUpdateMeasure`

### edubridge

- `edubridge.edubridgeAssignments`
- `edubridge.edubridgeRidStatement`

### ku

- `ku.kuGenerateTrusteeLiabilityAgreement`
- `ku.kuGenerateTrusteePowerOfAttorney`

### chatcoop

- `chatcoop.chatcoopCreateInvite`
- `chatcoop.chatcoopListAllInvites`
- `chatcoop.chatcoopListMyInvites`
- `chatcoop.chatcoopRestoreInvite`
- `chatcoop.chatcoopRevokeInvite`

## Не упомянутые запросы

- `Query.agreementTemplates`
- `Query.agreements`
- `Query.appsCatalogPendingModerations`
- `Query.appsPublishers`
- `Query.auditDocumentReproducibility`
- `Query.capitalCandidates`
- `Query.capitalCommit`
- `Query.capitalCommits`
- `Query.capitalComponentMetrics`
- `Query.capitalContributions`
- `Query.capitalContributor`
- `Query.capitalContributors`
- `Query.capitalCycles`
- `Query.capitalDeallocationLimit`
- `Query.capitalDebt`
- `Query.capitalDebts`
- `Query.capitalExpense`
- `Query.capitalExpenses`
- `Query.capitalFavorites`
- `Query.capitalGetContentRevision`
- `Query.capitalGetContentRevisions`
- `Query.capitalGetOpenTimer`
- `Query.capitalGetProcessInstance`
- `Query.capitalGetProcessInstances`
- `Query.capitalGetProcessTemplate`
- `Query.capitalGetProcessTemplates`
- `Query.capitalInvest`
- `Query.capitalInvests`
- `Query.capitalIssue`
- `Query.capitalIssueMetricBindings`
- `Query.capitalIssues`
- `Query.capitalMeasures`
- `Query.capitalMetricContributions`
- `Query.capitalMetricSeries`
- `Query.capitalMetricSuperposition`
- `Query.capitalMetricSuperpositionHistory`
- `Query.capitalMetricWave`
- `Query.capitalProgramExpense`
- `Query.capitalProgramExpenses`
- `Query.capitalProgramProperties`
- `Query.capitalProject`
- `Query.capitalProjectWithRelations`
- `Query.capitalProjects`
- `Query.capitalResult`
- `Query.capitalResults`
- `Query.capitalSegment`
- `Query.capitalSegments`
- `Query.capitalShareTransferState`
- `Query.capitalShareTransfers`
- `Query.capitalState`
- `Query.capitalStories`
- `Query.capitalStory`
- `Query.capitalTimeEntries`
- `Query.capitalTimeEntriesByIssues`
- `Query.capitalTimeStats`
- `Query.capitalVote`
- `Query.capitalVotes`
- `Query.cardcoopEntry`
- `Query.cardcoopEntryAvailable`
- `Query.cardcoopMyCard`
- `Query.chatcoopCheckUsernameAvailability`
- `Query.chatcoopGetAccountStatus`
- `Query.chatcoopGetMaxOriginServerTsForRoom`
- `Query.chatcoopGetRoomMessagesForUtcDate`
- `Query.chatcoopGetTranscription`
- `Query.chatcoopGetTranscriptions`
- `Query.chatcoopListCalendarEvents`
- `Query.chatcoopListCalendarRooms`
- `Query.chatcoopListNonProjectCommunicationRooms`
- `Query.chatcoopListProjectCommunicationRooms`
- `Query.chatcoopListSecretaryRooms`
- `Query.chatcoopListUtcDatesWithNewRoomMessages`
- `Query.cooperativeAgreements`
- `Query.cooperativePrograms`
- `Query.documentApprovalsSeedPlan`
- `Query.documentTemplateBlank`
- `Query.documentTemplates`
- `Query.documentTemplatesAttention`
- `Query.edubridgeAssignments`
- `Query.edubridgeAttention`
- `Query.edubridgeCatalog`
- `Query.edubridgeCatalogCourse`
- `Query.edubridgeConnectors`
- `Query.edubridgeContributionBrief`
- `Query.edubridgeContributionDocuments`
- `Query.edubridgeContributions`
- `Query.edubridgeCourse`
- `Query.edubridgeCourseEconomy`
- `Query.edubridgeCourseFeePreview`
- `Query.edubridgeCourseGroups`
- `Query.edubridgeCourses`
- `Query.edubridgeEconomySettings`
- `Query.edubridgeExpenses`
- `Query.edubridgeGroupLessons`
- `Query.edubridgeLessonCalendar`
- `Query.edubridgeMemberCard`
- `Query.edubridgeMembers`
- `Query.edubridgeMyAssignments`
- `Query.edubridgeMyContract`
- `Query.edubridgeMyContractDocument`
- `Query.edubridgeMyContributionDocuments`
- `Query.edubridgeMyContributions`
- `Query.edubridgeMyEnrollments`
- `Query.edubridgeMyGuaranteeClaimDocument`
- `Query.edubridgeMyGuarantees`
- `Query.edubridgeMyLearners`
- `Query.edubridgeMyLessons`
- `Query.edubridgeMySettlement`
- `Query.edubridgeMySettlementJournal`
- `Query.edubridgeMyShareReturnDocuments`
- `Query.edubridgeMyTeacherProfile`
- `Query.edubridgeMyTeachingGroups`
- `Query.edubridgeOnboardingState`
- `Query.edubridgeOpenGroups`
- `Query.edubridgePlatformCourses`
- `Query.edubridgeProgramFund`
- `Query.edubridgeQueue`
- `Query.edubridgeQuote`
- `Query.edubridgeRefundPreview`
- `Query.edubridgeReturnBalance`
- `Query.edubridgeSections`
- `Query.edubridgeTeacherApprovals`
- `Query.edubridgeTeacherContractDocument`
- `Query.edubridgeTeacherOptions`
- `Query.edubridgeTeachers`
- `Query.expenseFilesByProposal`
- `Query.expenseProposalsByMember`
- `Query.expenseRequisitesByProposal`
- `Query.getCapitalIssueLogs`
- `Query.getCapitalOnboardingState`
- `Query.getCapitalProjectLogs`
- `Query.getCurrentInstance`
- `Query.getInboxNotifications`
- `Query.getLedger`
- `Query.getLedgerHistory`
- `Query.getMyCertificate`
- `Query.getMyPendingPayouts`
- `Query.getMyWalletMovements`
- `Query.getNodeSyncState`
- `Query.getParticipantLoginSecurity`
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
- `Query.kuDecision`
- `Query.kuDecisions`
- `Query.kuPowersOfAttorney`
- `Query.kuTrustRequests`
- `Query.kuTrusteeDocuments`
- `Query.marketplaceAidStatementSignablePayload`
- `Query.marketplaceAplReceptionChairmanSignablePayloads`
- `Query.marketplaceAplReceptionSupplierSignablePayloads`
- `Query.marketplaceBranchInvestment`
- `Query.marketplaceCategoryOfferCounts`
- `Query.marketplaceCheckoutSignablePayloads`
- `Query.marketplaceCppStatus`
- `Query.marketplaceDefaultVitrine`
- `Query.marketplaceGetAvailabilityStats`
- `Query.marketplaceGetAvailableCategories`
- `Query.marketplaceGetAvailableCategoryTree`
- `Query.marketplaceGetBranchCurrentPeriod`
- `Query.marketplaceGetBranchEconomy`
- `Query.marketplaceGetBranchMovementParts`
- `Query.marketplaceGetBranchReserves`
- `Query.marketplaceGetBranchWalletHistory`
- `Query.marketplaceGetCart`
- `Query.marketplaceGetCategoryRules`
- `Query.marketplaceGetEconomyConfig`
- `Query.marketplaceGetEconomySettings`
- `Query.marketplaceGetOffer`
- `Query.marketplaceGetOrder`
- `Query.marketplaceGetOutgoingPayment`
- `Query.marketplaceGetPersonalEconomy`
- `Query.marketplaceGetPersonalWalletHistory`
- `Query.marketplaceGetShipment`
- `Query.marketplaceGetSupplierPaymentSettings`
- `Query.marketplaceHandoffCode`
- `Query.marketplaceInventoryMovements`
- `Query.marketplaceInvestAgreementSignablePayload`
- `Query.marketplaceInvestClaimSignablePayload`
- `Query.marketplaceInvestPropertyActSignablePayload`
- `Query.marketplaceInvestPropertyApprovalSignablePayload`
- `Query.marketplaceInvestPropertyStatementSignablePayload`
- `Query.marketplaceInvestStatementSignablePayload`
- `Query.marketplaceIssuanceActPayload`
- `Query.marketplaceIssuanceClosePayload`
- `Query.marketplaceIssuancePickScan`
- `Query.marketplaceIssuanceSaga`
- `Query.marketplaceIssuanceStatementPayload`
- `Query.marketplaceLedgerInvariants`
- `Query.marketplaceListAids`
- `Query.marketplaceListAllOffers`
- `Query.marketplaceListAllOrders`
- `Query.marketplaceListAplReceptionsAsSupplier`
- `Query.marketplaceListAplReceptionsByBraname`
- `Query.marketplaceListAvailableCategories`
- `Query.marketplaceListBranchOrders`
- `Query.marketplaceListBranchPeriods`
- `Query.marketplaceListCatalog`
- `Query.marketplaceListCategories`
- `Query.marketplaceListConsolidatedRequests`
- `Query.marketplaceListContainerTypes`
- `Query.marketplaceListContainers`
- `Query.marketplaceListCoopCategories`
- `Query.marketplaceListExpressPickupsByBraname`
- `Query.marketplaceListInventory`
- `Query.marketplaceListInventoryArchive`
- `Query.marketplaceListIssuanceSagas`
- `Query.marketplaceListIssuancesByBraname`
- `Query.marketplaceListKUDetails`
- `Query.marketplaceListModerationLog`
- `Query.marketplaceListMyOffers`
- `Query.marketplaceListMyOrders`
- `Query.marketplaceListMyReturnClaims`
- `Query.marketplaceListOutgoingPayments`
- `Query.marketplaceListOutgoingPaymentsAsSupplier`
- `Query.marketplaceListPendingOffers`
- `Query.marketplaceListReturnClaimsByBraname`
- `Query.marketplaceListReviews`
- `Query.marketplaceListShipments`
- `Query.marketplaceListShipmentsByBraname`
- `Query.marketplaceListStock`
- `Query.marketplaceListStockProposals`
- `Query.marketplaceListStorageCells`
- `Query.marketplaceListSupplierClaims`
- `Query.marketplaceListSupplierOrders`
- `Query.marketplaceListSupplierPickupOrders`
- `Query.marketplaceListSuppliers`
- `Query.marketplaceListWriteoffCandidates`
- `Query.marketplaceListWriteoffProposals`
- `Query.marketplaceMemberWallet`
- `Query.marketplaceMyInvestAgreement`
- `Query.marketplaceMyInvestHistory`
- `Query.marketplaceMyInvestments`
- `Query.marketplaceMyReviewByOrder`
- `Query.marketplaceMySupplierState`
- `Query.marketplaceOnboardingState`
- `Query.marketplaceOpenWriteoffDraft`
- `Query.marketplaceRegistrationOfferStatus`
- `Query.marketplaceResolveContainerByCode`
- `Query.marketplaceResolveScan`
- `Query.marketplaceReturnClaim`
- `Query.marketplaceReturnClaimChairmanSignablePayload`
- `Query.marketplaceReturnClaimSignablePayload`
- `Query.marketplaceReviewSummary`
- `Query.marketplaceStockIssuancePayloads`
- `Query.marketplaceStockProposalSignablePayloads`
- `Query.marketplaceSupplierClaim`
- `Query.marketplaceSupplierClaimSummary`
- `Query.marketplaceSupplierProfile`
- `Query.marketplaceWhoAmI`
- `Query.marketplaceWriteoffPendingConfirmations`
- `Query.marketplaceWriteoffProposal`
- `Query.marketplaceWriteoffProtocolDocument`
- `Query.marketplaceWriteoffServiceMemoSignablePayload`
- `Query.marketplaceWriteoffStatementSignablePayload`
- `Query.myPublisherPackages`
- `Query.myPublisherTokens`
- `Query.participantIdentityForVerification`
- `Query.process`
- `Query.processContent`
- `Query.processes`
- `Query.reportsSubjects`
- `Query.sovietRobotCouncil`
- `Query.sovietRobotJournal`
- `Query.sovietRobotKeyStatus`
- `Query.sovietRobotKeys`
- `Query.sovietRobotRegistry`
- `Query.verificationReviewPhotos`
- `Query.verificationReviews`

## Не упомянутые мутации

- `Mutation.addAppsPublisher`
- `Mutation.addBranchWhitelist`
- `Mutation.applyDocumentApprovalsSeed`
- `Mutation.approveModeration`
- `Mutation.approveVerification`
- `Mutation.authorizeForceRecovery`
- `Mutation.capitalAddAuthor`
- `Mutation.capitalAddFavorite`
- `Mutation.capitalAddWorklog`
- `Mutation.capitalAllocateFunds`
- `Mutation.capitalApproveCommit`
- `Mutation.capitalArchiveComponentMetric`
- `Mutation.capitalCalculateVotes`
- `Mutation.capitalCloseProject`
- `Mutation.capitalCompleteProcessStep`
- `Mutation.capitalCompleteRegistration`
- `Mutation.capitalCompleteVoting`
- `Mutation.capitalConvertSegment`
- `Mutation.capitalCreateCommit`
- `Mutation.capitalCreateComponentMetric`
- `Mutation.capitalCreateCycle`
- `Mutation.capitalCreateDebt`
- `Mutation.capitalCreateExpense`
- `Mutation.capitalCreateIssue`
- `Mutation.capitalCreateLocalProject`
- `Mutation.capitalCreateProcessTemplate`
- `Mutation.capitalCreateProgramExpense`
- `Mutation.capitalCreateProgramInvest`
- `Mutation.capitalCreateProgramProperty`
- `Mutation.capitalCreateProject`
- `Mutation.capitalCreateProjectInvest`
- `Mutation.capitalCreateProjectProperty`
- `Mutation.capitalCreateStory`
- `Mutation.capitalDeallocateFunds`
- `Mutation.capitalDeclineCommit`
- `Mutation.capitalDeleteIssue`
- `Mutation.capitalDeleteProcessTemplate`
- `Mutation.capitalDeleteProject`
- `Mutation.capitalDeleteStory`
- `Mutation.capitalEditContributor`
- `Mutation.capitalEditProject`
- `Mutation.capitalFinalizeProject`
- `Mutation.capitalFundProgram`
- `Mutation.capitalGenerateComponentGenerationContract`
- `Mutation.capitalGenerateProgramMoneyInvestStatement`
- `Mutation.capitalGenerateRegistrationDocuments`
- `Mutation.capitalImportContributor`
- `Mutation.capitalLogMetricContribution`
- `Mutation.capitalMakeClearance`
- `Mutation.capitalMoveIssueToComponent`
- `Mutation.capitalOpenProject`
- `Mutation.capitalPauseTimer`
- `Mutation.capitalPushResult`
- `Mutation.capitalRefreshProgram`
- `Mutation.capitalRefreshSegment`
- `Mutation.capitalRegisterContributor`
- `Mutation.capitalRemoveFavorite`
- `Mutation.capitalRestoreContentRevision`
- `Mutation.capitalResumeTimer`
- `Mutation.capitalSetConfig`
- `Mutation.capitalSetIssueMetricBindings`
- `Mutation.capitalSetMaster`
- `Mutation.capitalSetPlan`
- `Mutation.capitalSetProjectDevelopmentRepositoryUrl`
- `Mutation.capitalSetProjectPriority`
- `Mutation.capitalSignActAsChairman`
- `Mutation.capitalSignActAsContributor`
- `Mutation.capitalSignProgramPropertyAct`
- `Mutation.capitalStartProcess`
- `Mutation.capitalStartProject`
- `Mutation.capitalStartTimer`
- `Mutation.capitalStartVoting`
- `Mutation.capitalStopProject`
- `Mutation.capitalStopTimer`
- `Mutation.capitalSubmitVote`
- `Mutation.capitalTopupProgramExpensePool`
- `Mutation.capitalTransferShare`
- `Mutation.capitalUpdateComponentMetric`
- `Mutation.capitalUpdateIssue`
- `Mutation.capitalUpdateMeasure`
- `Mutation.capitalUpdateProcessTemplate`
- `Mutation.capitalUpdateStory`
- `Mutation.cardcoopRequestEntryDisclosure`
- `Mutation.cardcoopTakeEntryProfile`
- `Mutation.chatcoopCreateAccount`
- `Mutation.chatcoopCreateCalendarEvent`
- `Mutation.chatcoopCreateCalendarIcsSubscription`
- `Mutation.chatcoopCreateSecretaryRoom`
- `Mutation.chatcoopDeleteCalendarEvent`
- `Mutation.chatcoopRemoveSecretaryRoom`
- `Mutation.chatcoopUpdateCalendarEvent`
- `Mutation.chatcoopUpdateTranscriptionMemo`
- `Mutation.completeCapitalOnboardingStep`
- `Mutation.confirmAgreement`
- `Mutation.createWebPushSubscription`
- `Mutation.createWithdraw`
- `Mutation.deactivateWebPushSubscriptionById`
- `Mutation.declineAgreement`
- `Mutation.deleteAccount`
- `Mutation.deleteBranchWhitelist`
- `Mutation.edubridgeAddLearner`
- `Mutation.edubridgeArchiveLevel`
- `Mutation.edubridgeArchiveSection`
- `Mutation.edubridgeCancelEnrollment`
- `Mutation.edubridgeCancelGroupUnderfilled`
- `Mutation.edubridgeCancelLesson`
- `Mutation.edubridgeCheckConnector`
- `Mutation.edubridgeCloseAssignment`
- `Mutation.edubridgeConvertStatement`
- `Mutation.edubridgeCreateAssignment`
- `Mutation.edubridgeCreateCourse`
- `Mutation.edubridgeCreateExpense`
- `Mutation.edubridgeCreateGroup`
- `Mutation.edubridgeDeleteCourse`
- `Mutation.edubridgeFinishGroup`
- `Mutation.edubridgeGuaranteeStatement`
- `Mutation.edubridgeHoldContribution`
- `Mutation.edubridgeMarkLearnerRemoved`
- `Mutation.edubridgeMoveLesson`
- `Mutation.edubridgePlanLesson`
- `Mutation.edubridgeRemoveLearner`
- `Mutation.edubridgeReorderLevels`
- `Mutation.edubridgeReorderSections`
- `Mutation.edubridgeReportLesson`
- `Mutation.edubridgeRequestShareReturn`
- `Mutation.edubridgeRetryEnrollmentClose`
- `Mutation.edubridgeRetryTask`
- `Mutation.edubridgeRidAct`
- `Mutation.edubridgeRidStatement`
- `Mutation.edubridgeRidStorageAct`
- `Mutation.edubridgeSaveLevel`
- `Mutation.edubridgeSaveSection`
- `Mutation.edubridgeSaveTeacherProfile`
- `Mutation.edubridgeSetAssignmentRate`
- `Mutation.edubridgeSetConnectorCredentials`
- `Mutation.edubridgeSetConnectorEnabled`
- `Mutation.edubridgeSetCourseStatus`
- `Mutation.edubridgeSetEconomySettings`
- `Mutation.edubridgeSetGroupSchedule`
- `Mutation.edubridgeSetTeacherRate`
- `Mutation.edubridgeShareWithdrawStatement`
- `Mutation.edubridgeSignAct`
- `Mutation.edubridgeSignContract`
- `Mutation.edubridgeSignOffer`
- `Mutation.edubridgeSubmitContribution`
- `Mutation.edubridgeSubmitGuaranteeClaim`
- `Mutation.edubridgeSubscribe`
- `Mutation.edubridgeTerminateContract`
- `Mutation.edubridgeUpdateCourse`
- `Mutation.edubridgeUpdateGroup`
- `Mutation.edubridgeUpdateLearner`
- `Mutation.generateDocument`
- `Mutation.issueMyPublisherToken`
- `Mutation.kuApproveTrusted`
- `Mutation.kuCancelDecision`
- `Mutation.kuCloseDecision`
- `Mutation.kuCreateDecision`
- `Mutation.kuDeclineTrusted`
- `Mutation.kuExecDecision`
- `Mutation.kuGenerateEstablishmentDecision`
- `Mutation.kuGenerateEstablishmentPetition`
- `Mutation.kuGenerateMeetingBallot`
- `Mutation.kuGenerateMeetingDecision`
- `Mutation.kuGenerateMeetingProposal`
- `Mutation.kuGenerateTrustedLiabilityAgreement`
- `Mutation.kuGenerateTrustedPowerOfAttorney`
- `Mutation.kuGenerateTrustedStatement`
- `Mutation.kuGenerateTrusteeLiabilityAgreement`
- `Mutation.kuGenerateTrusteePowerOfAttorney`
- `Mutation.kuJoinDecision`
- `Mutation.kuRequestTrusted`
- `Mutation.kuSignTrusteeAuthority`
- `Mutation.kuSignTrusteeLiability`
- `Mutation.kuStartDecision`
- `Mutation.kuVoteOnDecision`
- `Mutation.markAllNotificationsRead`
- `Mutation.markNotificationRead`
- `Mutation.marketplaceAcceptCpp`
- `Mutation.marketplaceAcceptOrdersBatch`
- `Mutation.marketplaceAcceptReturnAtVisit`
- `Mutation.marketplaceAddAvailableCategories`
- `Mutation.marketplaceAddAvailableCategoryTypes`
- `Mutation.marketplaceAddSupplier`
- `Mutation.marketplaceAddToCart`
- `Mutation.marketplaceAdmitSupplierClaim`
- `Mutation.marketplaceApproveInvestProperty`
- `Mutation.marketplaceApproveOffer`
- `Mutation.marketplaceApproveReturnVisit`
- `Mutation.marketplaceApproveSupplier`
- `Mutation.marketplaceAssignInventoryPlacement`
- `Mutation.marketplaceBindInventoryBarcode`
- `Mutation.marketplaceCancelAplReception`
- `Mutation.marketplaceCancelIssuance`
- `Mutation.marketplaceCancelOrder`
- `Mutation.marketplaceCancelStockOrder`
- `Mutation.marketplaceCancelStockProposal`
- `Mutation.marketplaceCancelWriteoffDraft`
- `Mutation.marketplaceCheckoutCart`
- `Mutation.marketplaceClaimInvestment`
- `Mutation.marketplaceClearAvailableCategories`
- `Mutation.marketplaceClearCart`
- `Mutation.marketplaceClearInventoryLabel`
- `Mutation.marketplaceCloseIssuance`
- `Mutation.marketplaceConfirmWriteoff`
- `Mutation.marketplaceCreateAid`
- `Mutation.marketplaceCreateAplReception`
- `Mutation.marketplaceCreateBranchExpense`
- `Mutation.marketplaceCreateContainerType`
- `Mutation.marketplaceCreateContainers`
- `Mutation.marketplaceCreateCustomCategory`
- `Mutation.marketplaceCreateExpressReception`
- `Mutation.marketplaceCreateInvestProperty`
- `Mutation.marketplaceCreateOffer`
- `Mutation.marketplaceCreateReturnClaim`
- `Mutation.marketplaceCreateReview`
- `Mutation.marketplaceCreateShipment`
- `Mutation.marketplaceCreateStockProposal`
- `Mutation.marketplaceCreateStorageCell`
- `Mutation.marketplaceCreateStorageGrid`
- `Mutation.marketplaceCreateWriteoffDraft`
- `Mutation.marketplaceDeclineInvestProperty`
- `Mutation.marketplaceDeclineOrdersBatch`
- `Mutation.marketplaceDeclineStockProposal`
- `Mutation.marketplaceDeleteBranchReserve`
- `Mutation.marketplaceDeleteCustomCategory`
- `Mutation.marketplaceDeleteTrusteeWeight`
- `Mutation.marketplaceDetailKU`
- `Mutation.marketplaceDistributeBranchFunds`
- `Mutation.marketplaceFinalizeStockIssuance`
- `Mutation.marketplaceFixIssuanceFact`
- `Mutation.marketplaceGenerateInventoryLabel`
- `Mutation.marketplaceHandBackReturn`
- `Mutation.marketplaceInvestMoney`
- `Mutation.marketplaceMoveContainer`
- `Mutation.marketplacePublishStock`
- `Mutation.marketplaceReadyIssue`
- `Mutation.marketplaceRejectOffer`
- `Mutation.marketplaceRejectReturnAtVisit`
- `Mutation.marketplaceRejectReturnRemote`
- `Mutation.marketplaceRejectSupplier`
- `Mutation.marketplaceRemoveAvailableCategories`
- `Mutation.marketplaceRemoveAvailableCategoryTypes`
- `Mutation.marketplaceRemoveCooperativeLogo`
- `Mutation.marketplaceRemoveFromCart`
- `Mutation.marketplaceRenameStorageSection`
- `Mutation.marketplaceReplaceAvailableItems`
- `Mutation.marketplaceRepublishOffer`
- `Mutation.marketplaceRequestSupplier`
- `Mutation.marketplaceResumeSupplier`
- `Mutation.marketplaceRetireStorageCells`
- `Mutation.marketplaceRetryKUGeocode`
- `Mutation.marketplaceSetAidLimit`
- `Mutation.marketplaceSetBranchReserve`
- `Mutation.marketplaceSetCartDeliveryPoint`
- `Mutation.marketplaceSetInitiatorShare`
- `Mutation.marketplaceSetKUStatus`
- `Mutation.marketplaceSetMembershipFee`
- `Mutation.marketplaceSetOfferWarranty`
- `Mutation.marketplaceSetReturnShare`
- `Mutation.marketplaceSetReviewStatus`
- `Mutation.marketplaceSetSupplierPayoutMethod`
- `Mutation.marketplaceSetTrusteeWeight`
- `Mutation.marketplaceSignAplReceptionAsChairman`
- `Mutation.marketplaceSignAplReceptionAsSupplier`
- `Mutation.marketplaceSignInvestAgreement`
- `Mutation.marketplaceSignInvestPropertyAct`
- `Mutation.marketplaceSignIssuanceAct`
- `Mutation.marketplaceSignIssuanceStatement`
- `Mutation.marketplaceSignOnboardingOffer`
- `Mutation.marketplaceSplitInventory`
- `Mutation.marketplaceSubmitWriteoffDraft`
- `Mutation.marketplaceSuspendSupplier`
- `Mutation.marketplaceSwitchSupplierModel`
- `Mutation.marketplaceUnpublishStock`
- `Mutation.marketplaceUpdateCartItem`
- `Mutation.marketplaceUpdateContainer`
- `Mutation.marketplaceUpdateCooperativeProfile`
- `Mutation.marketplaceUpdateMyReview`
- `Mutation.marketplaceUpdateMySupplierProfile`
- `Mutation.marketplaceUpdateOffer`
- `Mutation.marketplaceUpdateStorageCell`
- `Mutation.marketplaceUpdateWriteoffDraft`
- `Mutation.marketplaceUploadCooperativeLogo`
- `Mutation.marketplaceWithdrawOffer`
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
- `Mutation.resetParticipantTwoFactor`
- `Mutation.revokeMyPublisherToken`
- `Mutation.revokeParticipantKey`
- `Mutation.saveCapitalProgramDocDataHash`
- `Mutation.saveMyPassport`
- `Mutation.sendAgreement`
- `Mutation.setBranchPrivate`
- `Mutation.setRecoveryStrategy`
- `Mutation.sovietRobotDelegateKey`
- `Mutation.sovietRobotRetryDecision`
- `Mutation.sovietRobotRevokeKey`
- `Mutation.unverifyParticipant`
- `Mutation.uploadAvatar`
- `Mutation.verifyEmail`
- `Mutation.verifyParticipantOnsite`
- `Mutation.walmoveWallets`

## Таблица операций

| Операция | Страницы |
| --- | --- |
| `Query.agreementTemplates` | — |
| `Query.agreements` | — |
| `Query.appsCatalogPendingModerations` | — |
| `Query.appsCatalogRemotePackages` | components/docs/docs/new/chairman/app-store.md |
| `Query.appsPublishers` | — |
| `Query.auditDocumentReproducibility` | — |
| `Query.buildInitialReportEdits` | components/docs/docs/new/buh/forms.md |
| `Query.candidates` | components/docs/docs/new/council/participants.md |
| `Query.capitalCandidates` | — |
| `Query.capitalCommit` | — |
| `Query.capitalCommits` | — |
| `Query.capitalComponentMetrics` | — |
| `Query.capitalContributions` | — |
| `Query.capitalContributor` | — |
| `Query.capitalContributors` | — |
| `Query.capitalCycles` | — |
| `Query.capitalDeallocationLimit` | — |
| `Query.capitalDebt` | — |
| `Query.capitalDebts` | — |
| `Query.capitalExpense` | — |
| `Query.capitalExpenses` | — |
| `Query.capitalFavorites` | — |
| `Query.capitalGetContentRevision` | — |
| `Query.capitalGetContentRevisions` | — |
| `Query.capitalGetOpenTimer` | — |
| `Query.capitalGetProcessInstance` | — |
| `Query.capitalGetProcessInstances` | — |
| `Query.capitalGetProcessTemplate` | — |
| `Query.capitalGetProcessTemplates` | — |
| `Query.capitalInvest` | — |
| `Query.capitalInvests` | — |
| `Query.capitalIssue` | — |
| `Query.capitalIssueMetricBindings` | — |
| `Query.capitalIssues` | — |
| `Query.capitalMeasures` | — |
| `Query.capitalMetricContributions` | — |
| `Query.capitalMetricSeries` | — |
| `Query.capitalMetricSuperposition` | — |
| `Query.capitalMetricSuperpositionHistory` | — |
| `Query.capitalMetricWave` | — |
| `Query.capitalProgramExpense` | — |
| `Query.capitalProgramExpenses` | — |
| `Query.capitalProgramProperties` | — |
| `Query.capitalProject` | — |
| `Query.capitalProjectWithRelations` | — |
| `Query.capitalProjects` | — |
| `Query.capitalResult` | — |
| `Query.capitalResults` | — |
| `Query.capitalSegment` | — |
| `Query.capitalSegments` | — |
| `Query.capitalShareTransferState` | — |
| `Query.capitalShareTransfers` | — |
| `Query.capitalState` | — |
| `Query.capitalStories` | — |
| `Query.capitalStory` | — |
| `Query.capitalTimeEntries` | — |
| `Query.capitalTimeEntriesByIssues` | — |
| `Query.capitalTimeStats` | — |
| `Query.capitalVote` | — |
| `Query.capitalVotes` | — |
| `Query.cardcoopEntry` | — |
| `Query.cardcoopEntryAvailable` | — |
| `Query.cardcoopMyCard` | — |
| `Query.chairmanApproval` | components/docs/docs/new/chairman/approval-requests.md |
| `Query.chairmanApprovals` | components/docs/docs/new/chairman/approval-requests.md |
| `Query.chatcoopCheckUsernameAvailability` | — |
| `Query.chatcoopGetAccountStatus` | — |
| `Query.chatcoopGetMaxOriginServerTsForRoom` | — |
| `Query.chatcoopGetRoomMessagesForUtcDate` | — |
| `Query.chatcoopGetTranscription` | — |
| `Query.chatcoopGetTranscriptions` | — |
| `Query.chatcoopListCalendarEvents` | — |
| `Query.chatcoopListCalendarRooms` | — |
| `Query.chatcoopListNonProjectCommunicationRooms` | — |
| `Query.chatcoopListProjectCommunicationRooms` | — |
| `Query.chatcoopListSecretaryRooms` | — |
| `Query.chatcoopListUtcDatesWithNewRoomMessages` | — |
| `Query.checkExpenseCounterpartyRequisites` | components/docs/docs/new/expenses/counterparties.md |
| `Query.checkReportReadiness` | components/docs/docs/new/buh/forms.md |
| `Query.cooperativeAgreements` | — |
| `Query.cooperativePrograms` | — |
| `Query.documentApprovalsSeedPlan` | — |
| `Query.documentTemplateBlank` | — |
| `Query.documentTemplates` | — |
| `Query.documentTemplatesAttention` | — |
| `Query.edubridgeAssignments` | — |
| `Query.edubridgeAttention` | — |
| `Query.edubridgeCatalog` | — |
| `Query.edubridgeCatalogCourse` | — |
| `Query.edubridgeConnectors` | — |
| `Query.edubridgeContributionBrief` | — |
| `Query.edubridgeContributionDocuments` | — |
| `Query.edubridgeContributions` | — |
| `Query.edubridgeCourse` | — |
| `Query.edubridgeCourseEconomy` | — |
| `Query.edubridgeCourseFeePreview` | — |
| `Query.edubridgeCourseGroups` | — |
| `Query.edubridgeCourses` | — |
| `Query.edubridgeEconomySettings` | — |
| `Query.edubridgeExpenses` | — |
| `Query.edubridgeGroupLessons` | — |
| `Query.edubridgeLessonCalendar` | — |
| `Query.edubridgeMemberCard` | — |
| `Query.edubridgeMembers` | — |
| `Query.edubridgeMyAssignments` | — |
| `Query.edubridgeMyContract` | — |
| `Query.edubridgeMyContractDocument` | — |
| `Query.edubridgeMyContributionDocuments` | — |
| `Query.edubridgeMyContributions` | — |
| `Query.edubridgeMyEnrollments` | — |
| `Query.edubridgeMyGuaranteeClaimDocument` | — |
| `Query.edubridgeMyGuarantees` | — |
| `Query.edubridgeMyLearners` | — |
| `Query.edubridgeMyLessons` | — |
| `Query.edubridgeMySettlement` | — |
| `Query.edubridgeMySettlementJournal` | — |
| `Query.edubridgeMyShareReturnDocuments` | — |
| `Query.edubridgeMyTeacherProfile` | — |
| `Query.edubridgeMyTeachingGroups` | — |
| `Query.edubridgeOnboardingState` | — |
| `Query.edubridgeOpenGroups` | — |
| `Query.edubridgePlatformCourses` | — |
| `Query.edubridgeProgramFund` | — |
| `Query.edubridgeQueue` | — |
| `Query.edubridgeQuote` | — |
| `Query.edubridgeRefundPreview` | — |
| `Query.edubridgeReturnBalance` | — |
| `Query.edubridgeSections` | — |
| `Query.edubridgeTeacherApprovals` | — |
| `Query.edubridgeTeacherContractDocument` | — |
| `Query.edubridgeTeacherOptions` | — |
| `Query.edubridgeTeachers` | — |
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
| `Query.getAgenda` | components/docs/docs/new/council/agenda.md, components/docs/docs/new/council/meetings.md, components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/registration/accept.md |
| `Query.getAssignableRoles` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getAvailableReports` | components/docs/docs/new/buh/forms.md, components/docs/docs/new/buh/index.md |
| `Query.getBranches` | components/docs/docs/new/chairman/cooperative-branches.md, components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Query.getCandidateIntake` | components/docs/docs/new/council/participants.md, components/docs/docs/new/registration/accept.md |
| `Query.getCapabilitySets` | components/docs/docs/new/chairman/access-roles.md |
| `Query.getCapitalIssueLogs` | — |
| `Query.getCapitalOnboardingState` | — |
| `Query.getCapitalProjectLogs` | — |
| `Query.getChairmanOnboardingState` | components/docs/docs/new/chairman/onboarding.md |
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
| `Query.getProgramWallet` | components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/participant/wallet.md |
| `Query.getProgramWallets` | components/docs/docs/new/participant/wallet.md |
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
| `Query.kuDecision` | — |
| `Query.kuDecisions` | — |
| `Query.kuPowersOfAttorney` | — |
| `Query.kuTrustRequests` | — |
| `Query.kuTrusteeDocuments` | — |
| `Query.listExpensePlans` | components/docs/docs/new/expenses/index.md, components/docs/docs/new/marketplace/branch-chairman/expense-plans.md |
| `Query.listReportDrafts` | components/docs/docs/new/buh/forms.md |
| `Query.lookupEntrepreneur` | components/docs/docs/new/dadata/index.md |
| `Query.lookupOrganization` | components/docs/docs/new/dadata/index.md |
| `Query.marketplaceAidStatementSignablePayload` | — |
| `Query.marketplaceAplReceptionChairmanSignablePayloads` | — |
| `Query.marketplaceAplReceptionSupplierSignablePayloads` | — |
| `Query.marketplaceBranchInvestment` | — |
| `Query.marketplaceCategoryOfferCounts` | — |
| `Query.marketplaceCheckoutSignablePayloads` | — |
| `Query.marketplaceCppStatus` | — |
| `Query.marketplaceDefaultVitrine` | — |
| `Query.marketplaceGetAvailabilityStats` | — |
| `Query.marketplaceGetAvailableCategories` | — |
| `Query.marketplaceGetAvailableCategoryTree` | — |
| `Query.marketplaceGetBranchCurrentPeriod` | — |
| `Query.marketplaceGetBranchEconomy` | — |
| `Query.marketplaceGetBranchMovementParts` | — |
| `Query.marketplaceGetBranchReserves` | — |
| `Query.marketplaceGetBranchWalletHistory` | — |
| `Query.marketplaceGetCart` | — |
| `Query.marketplaceGetCategoryRules` | — |
| `Query.marketplaceGetEconomyConfig` | — |
| `Query.marketplaceGetEconomySettings` | — |
| `Query.marketplaceGetOffer` | — |
| `Query.marketplaceGetOrder` | — |
| `Query.marketplaceGetOutgoingPayment` | — |
| `Query.marketplaceGetPersonalEconomy` | — |
| `Query.marketplaceGetPersonalWalletHistory` | — |
| `Query.marketplaceGetShipment` | — |
| `Query.marketplaceGetSupplierPaymentSettings` | — |
| `Query.marketplaceHandoffCode` | — |
| `Query.marketplaceInventoryMovements` | — |
| `Query.marketplaceInvestAgreementSignablePayload` | — |
| `Query.marketplaceInvestClaimSignablePayload` | — |
| `Query.marketplaceInvestPropertyActSignablePayload` | — |
| `Query.marketplaceInvestPropertyApprovalSignablePayload` | — |
| `Query.marketplaceInvestPropertyStatementSignablePayload` | — |
| `Query.marketplaceInvestStatementSignablePayload` | — |
| `Query.marketplaceIssuanceActPayload` | — |
| `Query.marketplaceIssuanceClosePayload` | — |
| `Query.marketplaceIssuancePickScan` | — |
| `Query.marketplaceIssuanceSaga` | — |
| `Query.marketplaceIssuanceStatementPayload` | — |
| `Query.marketplaceLedgerInvariants` | — |
| `Query.marketplaceListAids` | — |
| `Query.marketplaceListAllOffers` | — |
| `Query.marketplaceListAllOrders` | — |
| `Query.marketplaceListAplReceptionsAsSupplier` | — |
| `Query.marketplaceListAplReceptionsByBraname` | — |
| `Query.marketplaceListAvailableCategories` | — |
| `Query.marketplaceListBranchOrders` | — |
| `Query.marketplaceListBranchPeriods` | — |
| `Query.marketplaceListCatalog` | — |
| `Query.marketplaceListCategories` | — |
| `Query.marketplaceListConsolidatedRequests` | — |
| `Query.marketplaceListContainerTypes` | — |
| `Query.marketplaceListContainers` | — |
| `Query.marketplaceListCoopCategories` | — |
| `Query.marketplaceListExpressPickupsByBraname` | — |
| `Query.marketplaceListInventory` | — |
| `Query.marketplaceListInventoryArchive` | — |
| `Query.marketplaceListIssuanceSagas` | — |
| `Query.marketplaceListIssuancesByBraname` | — |
| `Query.marketplaceListKUDetails` | — |
| `Query.marketplaceListModerationLog` | — |
| `Query.marketplaceListMyOffers` | — |
| `Query.marketplaceListMyOrders` | — |
| `Query.marketplaceListMyReturnClaims` | — |
| `Query.marketplaceListOutgoingPayments` | — |
| `Query.marketplaceListOutgoingPaymentsAsSupplier` | — |
| `Query.marketplaceListPendingOffers` | — |
| `Query.marketplaceListReturnClaimsByBraname` | — |
| `Query.marketplaceListReviews` | — |
| `Query.marketplaceListShipments` | — |
| `Query.marketplaceListShipmentsByBraname` | — |
| `Query.marketplaceListStock` | — |
| `Query.marketplaceListStockProposals` | — |
| `Query.marketplaceListStorageCells` | — |
| `Query.marketplaceListSupplierClaims` | — |
| `Query.marketplaceListSupplierOrders` | — |
| `Query.marketplaceListSupplierPickupOrders` | — |
| `Query.marketplaceListSuppliers` | — |
| `Query.marketplaceListWriteoffCandidates` | — |
| `Query.marketplaceListWriteoffProposals` | — |
| `Query.marketplaceMemberWallet` | — |
| `Query.marketplaceMyInvestAgreement` | — |
| `Query.marketplaceMyInvestHistory` | — |
| `Query.marketplaceMyInvestments` | — |
| `Query.marketplaceMyReviewByOrder` | — |
| `Query.marketplaceMySupplierState` | — |
| `Query.marketplaceOnboardingState` | — |
| `Query.marketplaceOpenWriteoffDraft` | — |
| `Query.marketplaceRegistrationOfferStatus` | — |
| `Query.marketplaceResolveContainerByCode` | — |
| `Query.marketplaceResolveScan` | — |
| `Query.marketplaceReturnClaim` | — |
| `Query.marketplaceReturnClaimChairmanSignablePayload` | — |
| `Query.marketplaceReturnClaimSignablePayload` | — |
| `Query.marketplaceReviewSummary` | — |
| `Query.marketplaceStockIssuancePayloads` | — |
| `Query.marketplaceStockProposalSignablePayloads` | — |
| `Query.marketplaceSupplierClaim` | — |
| `Query.marketplaceSupplierClaimSummary` | — |
| `Query.marketplaceSupplierProfile` | — |
| `Query.marketplaceWhoAmI` | — |
| `Query.marketplaceWriteoffPendingConfirmations` | — |
| `Query.marketplaceWriteoffProposal` | — |
| `Query.marketplaceWriteoffProtocolDocument` | — |
| `Query.marketplaceWriteoffServiceMemoSignablePayload` | — |
| `Query.marketplaceWriteoffStatementSignablePayload` | — |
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
| `Query.sovietRobotCouncil` | — |
| `Query.sovietRobotJournal` | — |
| `Query.sovietRobotKeyStatus` | — |
| `Query.sovietRobotKeys` | — |
| `Query.sovietRobotRegistry` | — |
| `Query.validateReportEdits` | components/docs/docs/new/buh/forms.md |
| `Query.verificationReviewPhotos` | — |
| `Query.verificationReviews` | — |
| `Mutation.activateTwoFactor` | components/docs/docs/new/participant/settings.md |
| `Mutation.addAppsPublisher` | — |
| `Mutation.addBranchWhitelist` | — |
| `Mutation.addParticipant` | components/docs/docs/new/council/participants.md, components/docs/docs/new/registration/accept.md |
| `Mutation.addPaymentMethod` | components/docs/docs/new/participant/requisites.md |
| `Mutation.addTrustedAccount` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.applyDocumentApprovalsSeed` | — |
| `Mutation.approveModeration` | — |
| `Mutation.approveVerification` | — |
| `Mutation.archiveExpenseCounterparty` | components/docs/docs/new/expenses/counterparties.md |
| `Mutation.assignCapabilitySet` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.assignRole` | components/docs/docs/new/chairman/access-roles.md |
| `Mutation.authorizeDecision` | components/docs/docs/new/edubridge/admin/configure.md, components/docs/docs/new/registration/accept.md |
| `Mutation.authorizeForceRecovery` | — |
| `Mutation.cancelMembershipExit` | components/docs/docs/new/participant/settings.md |
| `Mutation.capitalAddAuthor` | — |
| `Mutation.capitalAddFavorite` | — |
| `Mutation.capitalAddWorklog` | — |
| `Mutation.capitalAllocateFunds` | — |
| `Mutation.capitalApproveCommit` | — |
| `Mutation.capitalArchiveComponentMetric` | — |
| `Mutation.capitalCalculateVotes` | — |
| `Mutation.capitalCloseProject` | — |
| `Mutation.capitalCompleteProcessStep` | — |
| `Mutation.capitalCompleteRegistration` | — |
| `Mutation.capitalCompleteVoting` | — |
| `Mutation.capitalConvertSegment` | — |
| `Mutation.capitalCreateCommit` | — |
| `Mutation.capitalCreateComponentMetric` | — |
| `Mutation.capitalCreateCycle` | — |
| `Mutation.capitalCreateDebt` | — |
| `Mutation.capitalCreateExpense` | — |
| `Mutation.capitalCreateIssue` | — |
| `Mutation.capitalCreateLocalProject` | — |
| `Mutation.capitalCreateProcessTemplate` | — |
| `Mutation.capitalCreateProgramExpense` | — |
| `Mutation.capitalCreateProgramInvest` | — |
| `Mutation.capitalCreateProgramProperty` | — |
| `Mutation.capitalCreateProject` | — |
| `Mutation.capitalCreateProjectInvest` | — |
| `Mutation.capitalCreateProjectProperty` | — |
| `Mutation.capitalCreateStory` | — |
| `Mutation.capitalDeallocateFunds` | — |
| `Mutation.capitalDeclineCommit` | — |
| `Mutation.capitalDeleteIssue` | — |
| `Mutation.capitalDeleteProcessTemplate` | — |
| `Mutation.capitalDeleteProject` | — |
| `Mutation.capitalDeleteStory` | — |
| `Mutation.capitalEditContributor` | — |
| `Mutation.capitalEditProject` | — |
| `Mutation.capitalFinalizeProject` | — |
| `Mutation.capitalFundProgram` | — |
| `Mutation.capitalGenerateCapitalizationAgreement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateCapitalizationMoneyInvestStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateCapitalizationPropertyInvestAct` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateCapitalizationPropertyInvestDecision` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateCapitalizationPropertyInvestStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateCapitalizationToMainWalletConvertStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateComponentGenerationContract` | — |
| `Mutation.capitalGenerateExpenseDecision` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateExpenseStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationContract` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationConvertStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationMoneyInvestStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationPropertyInvestAct` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationPropertyInvestDecision` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGenerationPropertyInvestStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGetLoanDecision` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateGetLoanStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateProgramMoneyInvestStatement` | — |
| `Mutation.capitalGenerateProjectGenerationContract` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateRegistrationDocuments` | — |
| `Mutation.capitalGenerateResultContributionAct` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateResultContributionDecision` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalGenerateResultContributionStatement` | components/docs/docs/new/factory/index.md |
| `Mutation.capitalImportContributor` | — |
| `Mutation.capitalLogMetricContribution` | — |
| `Mutation.capitalMakeClearance` | — |
| `Mutation.capitalMoveIssueToComponent` | — |
| `Mutation.capitalOpenProject` | — |
| `Mutation.capitalPauseTimer` | — |
| `Mutation.capitalPushResult` | — |
| `Mutation.capitalRefreshProgram` | — |
| `Mutation.capitalRefreshSegment` | — |
| `Mutation.capitalRegisterContributor` | — |
| `Mutation.capitalRemoveFavorite` | — |
| `Mutation.capitalRestoreContentRevision` | — |
| `Mutation.capitalResumeTimer` | — |
| `Mutation.capitalSetConfig` | — |
| `Mutation.capitalSetIssueMetricBindings` | — |
| `Mutation.capitalSetMaster` | — |
| `Mutation.capitalSetPlan` | — |
| `Mutation.capitalSetProjectDevelopmentRepositoryUrl` | — |
| `Mutation.capitalSetProjectPriority` | — |
| `Mutation.capitalSignActAsChairman` | — |
| `Mutation.capitalSignActAsContributor` | — |
| `Mutation.capitalSignProgramPropertyAct` | — |
| `Mutation.capitalStartProcess` | — |
| `Mutation.capitalStartProject` | — |
| `Mutation.capitalStartTimer` | — |
| `Mutation.capitalStartVoting` | — |
| `Mutation.capitalStopProject` | — |
| `Mutation.capitalStopTimer` | — |
| `Mutation.capitalSubmitVote` | — |
| `Mutation.capitalTopupProgramExpensePool` | — |
| `Mutation.capitalTransferShare` | — |
| `Mutation.capitalUpdateComponentMetric` | — |
| `Mutation.capitalUpdateIssue` | — |
| `Mutation.capitalUpdateMeasure` | — |
| `Mutation.capitalUpdateProcessTemplate` | — |
| `Mutation.capitalUpdateStory` | — |
| `Mutation.cardcoopRequestEntryDisclosure` | — |
| `Mutation.cardcoopTakeEntryProfile` | — |
| `Mutation.chairmanConfirmApprove` | components/docs/docs/new/chairman/approval-requests.md |
| `Mutation.chairmanDeclineApprove` | components/docs/docs/new/chairman/approval-requests.md |
| `Mutation.changeProviderHostingPlan` | components/docs/docs/new/connection/dashboard.md |
| `Mutation.changeProviderTariff` | components/docs/docs/new/connection/dashboard.md |
| `Mutation.chatcoopCreateAccount` | — |
| `Mutation.chatcoopCreateCalendarEvent` | — |
| `Mutation.chatcoopCreateCalendarIcsSubscription` | — |
| `Mutation.chatcoopCreateSecretaryRoom` | — |
| `Mutation.chatcoopDeleteCalendarEvent` | — |
| `Mutation.chatcoopRemoveSecretaryRoom` | — |
| `Mutation.chatcoopUpdateCalendarEvent` | — |
| `Mutation.chatcoopUpdateTranscriptionMemo` | — |
| `Mutation.completeCapitalOnboardingStep` | — |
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
| `Mutation.edubridgeAddLearner` | — |
| `Mutation.edubridgeArchiveLevel` | — |
| `Mutation.edubridgeArchiveSection` | — |
| `Mutation.edubridgeCancelEnrollment` | — |
| `Mutation.edubridgeCancelGroupUnderfilled` | — |
| `Mutation.edubridgeCancelLesson` | — |
| `Mutation.edubridgeCheckConnector` | — |
| `Mutation.edubridgeCloseAssignment` | — |
| `Mutation.edubridgeConvertStatement` | — |
| `Mutation.edubridgeCreateAssignment` | — |
| `Mutation.edubridgeCreateCourse` | — |
| `Mutation.edubridgeCreateExpense` | — |
| `Mutation.edubridgeCreateGroup` | — |
| `Mutation.edubridgeDeleteCourse` | — |
| `Mutation.edubridgeFinishGroup` | — |
| `Mutation.edubridgeGuaranteeStatement` | — |
| `Mutation.edubridgeHoldContribution` | — |
| `Mutation.edubridgeMarkLearnerRemoved` | — |
| `Mutation.edubridgeMoveLesson` | — |
| `Mutation.edubridgePlanLesson` | — |
| `Mutation.edubridgeRemoveLearner` | — |
| `Mutation.edubridgeReorderLevels` | — |
| `Mutation.edubridgeReorderSections` | — |
| `Mutation.edubridgeReportLesson` | — |
| `Mutation.edubridgeRequestShareReturn` | — |
| `Mutation.edubridgeRetryEnrollmentClose` | — |
| `Mutation.edubridgeRetryTask` | — |
| `Mutation.edubridgeRidAct` | — |
| `Mutation.edubridgeRidStatement` | — |
| `Mutation.edubridgeRidStorageAct` | — |
| `Mutation.edubridgeSaveLevel` | — |
| `Mutation.edubridgeSaveSection` | — |
| `Mutation.edubridgeSaveTeacherProfile` | — |
| `Mutation.edubridgeSetAssignmentRate` | — |
| `Mutation.edubridgeSetConnectorCredentials` | — |
| `Mutation.edubridgeSetConnectorEnabled` | — |
| `Mutation.edubridgeSetCourseStatus` | — |
| `Mutation.edubridgeSetEconomySettings` | — |
| `Mutation.edubridgeSetGroupSchedule` | — |
| `Mutation.edubridgeSetTeacherRate` | — |
| `Mutation.edubridgeShareWithdrawStatement` | — |
| `Mutation.edubridgeSignAct` | — |
| `Mutation.edubridgeSignContract` | — |
| `Mutation.edubridgeSignOffer` | — |
| `Mutation.edubridgeSubmitContribution` | — |
| `Mutation.edubridgeSubmitGuaranteeClaim` | — |
| `Mutation.edubridgeSubscribe` | — |
| `Mutation.edubridgeTerminateContract` | — |
| `Mutation.edubridgeUpdateCourse` | — |
| `Mutation.edubridgeUpdateGroup` | — |
| `Mutation.edubridgeUpdateLearner` | — |
| `Mutation.enrollTwoFactor` | components/docs/docs/new/participant/settings.md |
| `Mutation.generateAnnualGeneralMeetAgendaDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateAnnualGeneralMeetDecisionDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateAnnualGeneralMeetNotificationDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
| `Mutation.generateBallotForAnnualGeneralMeetDocument` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/factory/index.md, components/docs/docs/new/meet/index.md |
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
| `Mutation.initSystem` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.installExtension` | components/docs/docs/new/chairman/app-store.md, components/docs/docs/new/chatcoop/install.md, components/docs/docs/new/edubridge/admin/install.md, components/docs/docs/new/ku/admin/install.md, components/docs/docs/new/marketplace/connection/install-market.md, components/docs/docs/new/robot/admin/install.md |
| `Mutation.installSystem` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.issueMyPublisherToken` | — |
| `Mutation.kuApproveTrusted` | — |
| `Mutation.kuCancelDecision` | — |
| `Mutation.kuCloseDecision` | — |
| `Mutation.kuCreateDecision` | — |
| `Mutation.kuDeclineTrusted` | — |
| `Mutation.kuExecDecision` | — |
| `Mutation.kuGenerateEstablishmentDecision` | — |
| `Mutation.kuGenerateEstablishmentPetition` | — |
| `Mutation.kuGenerateMeetingBallot` | — |
| `Mutation.kuGenerateMeetingDecision` | — |
| `Mutation.kuGenerateMeetingProposal` | — |
| `Mutation.kuGenerateTrustedLiabilityAgreement` | — |
| `Mutation.kuGenerateTrustedPowerOfAttorney` | — |
| `Mutation.kuGenerateTrustedStatement` | — |
| `Mutation.kuGenerateTrusteeLiabilityAgreement` | — |
| `Mutation.kuGenerateTrusteePowerOfAttorney` | — |
| `Mutation.kuJoinDecision` | — |
| `Mutation.kuRequestTrusted` | — |
| `Mutation.kuSignTrusteeAuthority` | — |
| `Mutation.kuSignTrusteeLiability` | — |
| `Mutation.kuStartDecision` | — |
| `Mutation.kuVoteOnDecision` | — |
| `Mutation.login` | components/docs/docs/new/installation/dev/auth.md |
| `Mutation.logout` | components/docs/docs/new/installation/dev/auth.md |
| `Mutation.markAllNotificationsRead` | — |
| `Mutation.markNotificationRead` | — |
| `Mutation.markReportPeriod` | components/docs/docs/new/buh/calendar.md |
| `Mutation.marketplaceAcceptCpp` | — |
| `Mutation.marketplaceAcceptOrdersBatch` | — |
| `Mutation.marketplaceAcceptReturnAtVisit` | — |
| `Mutation.marketplaceAddAvailableCategories` | — |
| `Mutation.marketplaceAddAvailableCategoryTypes` | — |
| `Mutation.marketplaceAddSupplier` | — |
| `Mutation.marketplaceAddToCart` | — |
| `Mutation.marketplaceAdmitSupplierClaim` | — |
| `Mutation.marketplaceApproveInvestProperty` | — |
| `Mutation.marketplaceApproveOffer` | — |
| `Mutation.marketplaceApproveReturnVisit` | — |
| `Mutation.marketplaceApproveSupplier` | — |
| `Mutation.marketplaceAssignInventoryPlacement` | — |
| `Mutation.marketplaceBindInventoryBarcode` | — |
| `Mutation.marketplaceCancelAplReception` | — |
| `Mutation.marketplaceCancelIssuance` | — |
| `Mutation.marketplaceCancelOrder` | — |
| `Mutation.marketplaceCancelStockOrder` | — |
| `Mutation.marketplaceCancelStockProposal` | — |
| `Mutation.marketplaceCancelWriteoffDraft` | — |
| `Mutation.marketplaceCheckoutCart` | — |
| `Mutation.marketplaceClaimInvestment` | — |
| `Mutation.marketplaceClearAvailableCategories` | — |
| `Mutation.marketplaceClearCart` | — |
| `Mutation.marketplaceClearInventoryLabel` | — |
| `Mutation.marketplaceCloseIssuance` | — |
| `Mutation.marketplaceConfirmWriteoff` | — |
| `Mutation.marketplaceCreateAid` | — |
| `Mutation.marketplaceCreateAplReception` | — |
| `Mutation.marketplaceCreateBranchExpense` | — |
| `Mutation.marketplaceCreateContainerType` | — |
| `Mutation.marketplaceCreateContainers` | — |
| `Mutation.marketplaceCreateCustomCategory` | — |
| `Mutation.marketplaceCreateExpressReception` | — |
| `Mutation.marketplaceCreateInvestProperty` | — |
| `Mutation.marketplaceCreateOffer` | — |
| `Mutation.marketplaceCreateReturnClaim` | — |
| `Mutation.marketplaceCreateReview` | — |
| `Mutation.marketplaceCreateShipment` | — |
| `Mutation.marketplaceCreateStockProposal` | — |
| `Mutation.marketplaceCreateStorageCell` | — |
| `Mutation.marketplaceCreateStorageGrid` | — |
| `Mutation.marketplaceCreateWriteoffDraft` | — |
| `Mutation.marketplaceDeclineInvestProperty` | — |
| `Mutation.marketplaceDeclineOrdersBatch` | — |
| `Mutation.marketplaceDeclineStockProposal` | — |
| `Mutation.marketplaceDeleteBranchReserve` | — |
| `Mutation.marketplaceDeleteCustomCategory` | — |
| `Mutation.marketplaceDeleteTrusteeWeight` | — |
| `Mutation.marketplaceDetailKU` | — |
| `Mutation.marketplaceDistributeBranchFunds` | — |
| `Mutation.marketplaceFinalizeStockIssuance` | — |
| `Mutation.marketplaceFixIssuanceFact` | — |
| `Mutation.marketplaceGenerateInventoryLabel` | — |
| `Mutation.marketplaceHandBackReturn` | — |
| `Mutation.marketplaceInvestMoney` | — |
| `Mutation.marketplaceMoveContainer` | — |
| `Mutation.marketplacePublishStock` | — |
| `Mutation.marketplaceReadyIssue` | — |
| `Mutation.marketplaceRejectOffer` | — |
| `Mutation.marketplaceRejectReturnAtVisit` | — |
| `Mutation.marketplaceRejectReturnRemote` | — |
| `Mutation.marketplaceRejectSupplier` | — |
| `Mutation.marketplaceRemoveAvailableCategories` | — |
| `Mutation.marketplaceRemoveAvailableCategoryTypes` | — |
| `Mutation.marketplaceRemoveCooperativeLogo` | — |
| `Mutation.marketplaceRemoveFromCart` | — |
| `Mutation.marketplaceRenameStorageSection` | — |
| `Mutation.marketplaceReplaceAvailableItems` | — |
| `Mutation.marketplaceRepublishOffer` | — |
| `Mutation.marketplaceRequestSupplier` | — |
| `Mutation.marketplaceResumeSupplier` | — |
| `Mutation.marketplaceRetireStorageCells` | — |
| `Mutation.marketplaceRetryKUGeocode` | — |
| `Mutation.marketplaceSetAidLimit` | — |
| `Mutation.marketplaceSetBranchReserve` | — |
| `Mutation.marketplaceSetCartDeliveryPoint` | — |
| `Mutation.marketplaceSetInitiatorShare` | — |
| `Mutation.marketplaceSetKUStatus` | — |
| `Mutation.marketplaceSetMembershipFee` | — |
| `Mutation.marketplaceSetOfferWarranty` | — |
| `Mutation.marketplaceSetReturnShare` | — |
| `Mutation.marketplaceSetReviewStatus` | — |
| `Mutation.marketplaceSetSupplierPayoutMethod` | — |
| `Mutation.marketplaceSetTrusteeWeight` | — |
| `Mutation.marketplaceSignAplReceptionAsChairman` | — |
| `Mutation.marketplaceSignAplReceptionAsSupplier` | — |
| `Mutation.marketplaceSignInvestAgreement` | — |
| `Mutation.marketplaceSignInvestPropertyAct` | — |
| `Mutation.marketplaceSignIssuanceAct` | — |
| `Mutation.marketplaceSignIssuanceStatement` | — |
| `Mutation.marketplaceSignOnboardingOffer` | — |
| `Mutation.marketplaceSplitInventory` | — |
| `Mutation.marketplaceSubmitWriteoffDraft` | — |
| `Mutation.marketplaceSuspendSupplier` | — |
| `Mutation.marketplaceSwitchSupplierModel` | — |
| `Mutation.marketplaceUnpublishStock` | — |
| `Mutation.marketplaceUpdateCartItem` | — |
| `Mutation.marketplaceUpdateContainer` | — |
| `Mutation.marketplaceUpdateCooperativeProfile` | — |
| `Mutation.marketplaceUpdateMyReview` | — |
| `Mutation.marketplaceUpdateMySupplierProfile` | — |
| `Mutation.marketplaceUpdateOffer` | — |
| `Mutation.marketplaceUpdateStorageCell` | — |
| `Mutation.marketplaceUpdateWriteoffDraft` | — |
| `Mutation.marketplaceUploadCooperativeLogo` | — |
| `Mutation.marketplaceWithdrawOffer` | — |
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
| `Mutation.reportExpenseItem` | components/docs/docs/new/cashier/advances.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/expenses/close.md |
| `Mutation.reportNotMe` | — |
| `Mutation.reportsEditFund` | components/docs/docs/new/buh/funds.md |
| `Mutation.requestCooperativeEndorsement` | — |
| `Mutation.requestEmailVerification` | components/docs/docs/new/registration/dev.md, components/docs/docs/new/registration/join.md |
| `Mutation.requestForceRecoveryConsent` | — |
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
| `Mutation.saveCapitalProgramDocDataHash` | — |
| `Mutation.saveMyPassport` | — |
| `Mutation.saveReportDraft` | components/docs/docs/new/buh/forms.md |
| `Mutation.selectBranch` | components/docs/docs/new/chairman/cooperative-branches.md |
| `Mutation.selectProviderTariff` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md |
| `Mutation.sendAgreement` | — |
| `Mutation.setBranchPrivate` | — |
| `Mutation.setLoginFactors` | components/docs/docs/new/participant/settings.md |
| `Mutation.setPaymentStatus` | components/docs/docs/new/cashier/index.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/payments.md, components/docs/docs/new/edubridge/admin/payments.md, components/docs/docs/new/expenses/cashier.md, components/docs/docs/new/participant/payments.md, components/docs/docs/new/participant/wallet-refund.md, components/docs/docs/new/participant/wallet-topup.md, components/docs/docs/new/participant/wallet.md, components/docs/docs/new/registration/accept.md |
| `Mutation.setRecoveryStrategy` | — |
| `Mutation.setWif` | components/docs/docs/new/chairman/cooperative-key.md, components/docs/docs/new/installation/chairman.md, components/docs/docs/new/installation/dev/init.md |
| `Mutation.signByPresiderOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.signBySecretaryOnAnnualGeneralMeet` | components/docs/docs/new/council/meetings.md, components/docs/docs/new/meet/index.md, components/docs/docs/new/participant/meetings.md |
| `Mutation.sovietRobotDelegateKey` | — |
| `Mutation.sovietRobotRetryDecision` | — |
| `Mutation.sovietRobotRevokeKey` | — |
| `Mutation.startInstall` | components/docs/docs/new/connection/index.md, components/docs/docs/new/installation/chairman.md |
| `Mutation.startResetKey` | components/docs/docs/new/installation/dev/init.md |
| `Mutation.submitExpenseReport` | components/docs/docs/new/cashier/expenses.md, components/docs/docs/new/cashier/payments.md, components/docs/docs/new/council/expenses.md, components/docs/docs/new/expenses/advances.md, components/docs/docs/new/expenses/close.md |
| `Mutation.subscribePackage` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.triggerNotificationWorkflow` | components/docs/docs/new/chairman/notifications-journal.md |
| `Mutation.uninstallExtension` | components/docs/docs/new/chairman/app-store.md |
| `Mutation.unverifyParticipant` | — |
| `Mutation.updateAccount` | components/docs/docs/new/council/participants.md, components/docs/docs/new/participant/profile.md |
| `Mutation.updateBankAccount` | components/docs/docs/new/participant/requisites.md |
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
