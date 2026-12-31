import { WorkflowDefinition } from '../types';
// Импорты воркфлоу для регистрации
import { workflow as welcomeWorkflow } from './welcome';
import { workflow as newAgendaItemWorkflow } from './new-agenda-item';
import { workflow as agendaDiscussionDigestWorkflow } from './agenda-discussion-digest';
import { workflow as incomingTransferWorkflow } from './incoming-transfer';
import { workflow as approvalRequestWorkflow } from './approval-request';
import { workflow as decisionApprovedWorkflow } from './decision-approved';
import { workflow as paymentPaidWorkflow } from './payment-paid';
import { workflow as paymentCancelledWorkflow } from './payment-cancelled';
import { workflow as paymentRefundedWorkflow } from './payment-refunded';
import { workflow as meetInitialWorkflow } from './meet-initial';
import { workflow as meetReminderStartWorkflow } from './meet-reminder-start';
import { workflow as meetStartedWorkflow } from './meet-started';
import { workflow as meetReminderEndWorkflow } from './meet-reminder-end';
import { workflow as meetRestartWorkflow } from './meet-restart';
import { workflow as meetEndedWorkflow } from './meet-ended';
import { workflow as approvalResponseWorkflow } from './approval-response';
import { workflow as newInitialPaymentRequestWorkflow } from './new-initial-payment-request';
import { workflow as newDepositPaymentRequestWorkflow } from './new-deposit-payment-request';
import { workflow as resetKeyWorkflow } from './reset-key';
import { workflow as newDeviceLoginWorkflow } from './new-device-login';
import { workflow as loginEmailCodeWorkflow } from './login-email-code';
import { workflow as dataExportVerificationCodeWorkflow } from './data-export-verification-code';
import { workflow as securityEventWorkflow } from './security-event';
import { workflow as inviteWorkflow } from './invite';
import { workflow as emailVerificationWorkflow } from './email-verification';
import { workflow as membershipExitConfirmationWorkflow } from './membership-exit-confirmation';
import { workflow as serverProvisionedWorkflow } from './server-provisioned';
import { workflow as decisionExpiredWorkflow } from './decision-expired';
import { workflow as documentEditionAvailableWorkflow } from './document-edition-available';
import { workflow as documentApprovalDeclinedWorkflow } from './document-approval-declined';
import { workflow as documentEditionReminderWorkflow } from './document-edition-reminder';
import { workflow as endorsementExpiringWorkflow } from './endorsement-expiring';
import { workflow as branchAuthorityExpiringWorkflow } from './branch-authority-expiring';
import { workflow as chatcoopCalendarEventCreatedWorkflow } from './chatcoop-calendar-event-created';
import { workflow as chatcoopCalendarEventUpdatedWorkflow } from './chatcoop-calendar-event-updated';
import { workflow as chatcoopInviteCreatedWorkflow } from './chatcoop-invite-created';
import { workflow as marketplaceAplSupplierSignRequestWorkflow } from './marketplace-apl-supplier-sign-request';
import { workflow as marketplaceAplReceptionCancelledBySupplierWorkflow } from './marketplace-apl-reception-cancelled-by-supplier';
import { workflow as marketplaceCashierNewPaymentWorkflow } from './marketplace-cashier-new-payment';
import { workflow as marketplaceSupplierPaymentConfirmedWorkflow } from './marketplace-supplier-payment-confirmed';
import { workflow as marketplaceSupplierPaymentDeclinedWorkflow } from './marketplace-supplier-payment-declined';
import { workflow as marketplaceOrderReadyWorkflow } from './marketplace-order-ready';
import { workflow as marketplaceReviewInviteWorkflow } from './marketplace-review-invite';
import { workflow as marketplaceIssuanceCloseReminderWorkflow } from './marketplace-issuance-close-reminder';
import { workflow as marketplaceIssuanceDecidedWorkflow } from './marketplace-issuance-decided';
import { workflow as marketplaceReturnCouncilDecidedWorkflow } from './marketplace-return-council-decided';
import { workflow as marketplaceReturnClaimSubmittedWorkflow } from './marketplace-return-claim-submitted';
import { workflow as marketplaceReturnClaimDecidedWorkflow } from './marketplace-return-claim-decided';
import { workflow as marketplaceReturnClaimFinalizedWorkflow } from './marketplace-return-claim-finalized';
import { workflow as marketplaceWriteoffDraftBuiltWorkflow } from './marketplace-writeoff-draft-built';
import { workflow as marketplaceWriteoffProposedWorkflow } from './marketplace-writeoff-proposed';
import { workflow as marketplaceWriteoffAuthorizedWorkflow } from './marketplace-writeoff-authorized';
import { workflow as marketplaceWriteoffExecutedWorkflow } from './marketplace-writeoff-executed';
import { workflow as marketplaceWriteoffRejectedWorkflow } from './marketplace-writeoff-rejected';
import { workflow as marketplaceNewOrderForSupplierWorkflow } from './marketplace-new-order-for-supplier';
import { workflow as marketplaceSupplierClaimIssuedWorkflow } from './marketplace-supplier-claim-issued';
import { workflow as marketplaceOrderDeclinedBySupplierWorkflow } from './marketplace-order-declined-by-supplier';
import { workflow as marketplaceOrderRefusedAtBranchWorkflow } from './marketplace-order-refused-at-branch';
import { workflow as marketplaceSecurePartChargedWorkflow } from './marketplace-secure-part-charged';
import { workflow as marketplaceInvestPropertySubmittedWorkflow } from './marketplace-invest-property-submitted';
import { workflow as marketplaceInvestPropertyDecidedWorkflow } from './marketplace-invest-property-decided';
import { workflow as marketplaceInvestReturnedWorkflow } from './marketplace-invest-returned';
import { workflow as marketplaceNewSupplierRequestWorkflow } from './marketplace-new-supplier-request';
import { workflow as marketplaceOfferOnModerationWorkflow } from './marketplace-offer-on-moderation';
import { workflow as marketplaceOfferApprovedWorkflow } from './marketplace-offer-approved';
import { workflow as marketplaceOfferRejectedWorkflow } from './marketplace-offer-rejected';
import { workflow as marketplaceSupplierApprovedWorkflow } from './marketplace-supplier-approved';
import { workflow as marketplaceAidPayoutConfirmedWorkflow } from './marketplace-aid-payout-confirmed';
import { workflow as marketplaceAidCouncilDecidedWorkflow } from './marketplace-aid-council-decided';
import { workflow as edubridgeAccessGrantedWorkflow } from './edubridge-access-granted';
import { workflow as edubridgeAccessExpiringWorkflow } from './edubridge-access-expiring';
import { workflow as edubridgeAccessNeedsAttentionWorkflow } from './edubridge-access-needs-attention';
import { workflow as edubridgeRidCouncilApprovedWorkflow } from './edubridge-rid-council-approved';
import { workflow as capitalPropertyStatementApprovedWorkflow } from './capital-property-statement-approved';
import { workflow as capitalPropertyAcceptedWorkflow } from './capital-property-accepted';
import { workflow as capitalProjectInvitationCreatedWorkflow } from './capital-project-invitation-created';
import { workflow as capitalProjectInvitationDeclinedWorkflow } from './capital-project-invitation-declined';
import { workflow as capitalProjectRoleAssignedWorkflow } from './capital-project-role-assigned';
import { workflow as branchVotingStartedWorkflow } from './branch-voting-started';
import { workflow as branchMeetingReminderWorkflow } from './branch-meeting-reminder';
import { workflow as branchTrustedRequestedWorkflow } from './branch-trusted-requested';
import { workflow as appRightsRequestedWorkflow } from './app-rights-requested';
import { workflow as branchTrustedResolvedWorkflow } from './branch-trusted-resolved';
import { workflow as expenseAdvanceReportReminderWorkflow } from './expense-advance-report-reminder';
// Epic 14 — биллинговые оповещения пайщикам
import { workflow as trialEndingWorkflow } from './trial-ending';
import { workflow as subscriptionPaymentDueWorkflow } from './subscription-payment-due';
import { workflow as subscriptionPastDueWorkflow } from './subscription-past-due';
import { workflow as subscriptionSuspendedWorkflow } from './subscription-suspended';
// Epic 13 v5.1 — квота докупки пакетов документооборота исчерпана
import { workflow as packageQuotaExceededWorkflow } from './package-quota-exceeded';
import { workflow as billingBalanceLowWorkflow } from './billing-balance-low';
import { workflow as billingBalanceDepletedWorkflow } from './billing-balance-depleted';
import { workflow as accessRoleAssignedWorkflow } from './access-role-assigned';
import { workflow as accessRoleRevokedWorkflow } from './access-role-revoked';
import { workflow as birthdayGreetingWorkflow } from './birthday-greeting';
import { workflow as informationalMailingWorkflow } from './informational-mailing';
import { workflow as intercoopLinkStatusWorkflow } from './intercoop-link-status';

// Импортируем все воркфлоу
export * as Welcome from './welcome';
export * as NewAgenda from './new-agenda-item';
export * as AgendaDiscussionDigest from './agenda-discussion-digest';
export * as NewTransfer from './incoming-transfer';
export * as ApprovalRequest from './approval-request';
export * as DecisionApproved from './decision-approved';
export * as PaymentPaid from './payment-paid';
export * as PaymentCancelled from './payment-cancelled';
export * as PaymentRefunded from './payment-refunded';
export * as MeetInitial from './meet-initial';
export * as MeetReminderStart from './meet-reminder-start';
export * as MeetStarted from './meet-started';
export * as MeetReminderEnd from './meet-reminder-end';
export * as MeetRestart from './meet-restart';
export * as MeetEnded from './meet-ended';
export * as ApprovalResponse from './approval-response';
export * as NewInitialPaymentRequest from './new-initial-payment-request';
export * as NewDepositPaymentRequest from './new-deposit-payment-request';
export * as ResetKey from './reset-key';
export * as NewDeviceLogin from './new-device-login';
export * as DataExportVerificationCode from './data-export-verification-code';
export * as LoginEmailCode from './login-email-code';
export * as SecurityEvent from './security-event';
export * as Invite from './invite';
export * as EmailVerification from './email-verification';
export * as MembershipExitConfirmation from './membership-exit-confirmation';
export * as ServerProvisioned from './server-provisioned';
export * as DecisionExpired from './decision-expired';
export * as DocumentEditionAvailable from './document-edition-available';
export * as DocumentApprovalDeclined from './document-approval-declined';
export * as DocumentEditionReminder from './document-edition-reminder';
export * as EndorsementExpiring from './endorsement-expiring';
export * as BranchAuthorityExpiring from './branch-authority-expiring';
export * as ChatCoopCalendarEventCreated from './chatcoop-calendar-event-created';
export * as ChatCoopCalendarEventUpdated from './chatcoop-calendar-event-updated';
export * as ChatCoopInviteCreated from './chatcoop-invite-created';
export * as MarketplaceAplSupplierSignRequest from './marketplace-apl-supplier-sign-request';
export * as MarketplaceAplReceptionCancelledBySupplier from './marketplace-apl-reception-cancelled-by-supplier';
export * as MarketplaceCashierNewPayment from './marketplace-cashier-new-payment';
export * as MarketplaceSupplierPaymentConfirmed from './marketplace-supplier-payment-confirmed';
export * as MarketplaceSupplierPaymentDeclined from './marketplace-supplier-payment-declined';
export * as MarketplaceOrderReady from './marketplace-order-ready';
export * as MarketplaceReviewInvite from './marketplace-review-invite';
export * as MarketplaceIssuanceCloseReminder from './marketplace-issuance-close-reminder';
export * as MarketplaceIssuanceDecided from './marketplace-issuance-decided';
export * as MarketplaceReturnCouncilDecided from './marketplace-return-council-decided';
export * as MarketplaceReturnClaimSubmitted from './marketplace-return-claim-submitted';
export * as MarketplaceReturnClaimDecided from './marketplace-return-claim-decided';
export * as MarketplaceReturnClaimFinalized from './marketplace-return-claim-finalized';
export * as MarketplaceWriteoffDraftBuilt from './marketplace-writeoff-draft-built';
export * as MarketplaceWriteoffProposed from './marketplace-writeoff-proposed';
export * as MarketplaceWriteoffAuthorized from './marketplace-writeoff-authorized';
export * as MarketplaceWriteoffExecuted from './marketplace-writeoff-executed';
export * as MarketplaceWriteoffRejected from './marketplace-writeoff-rejected';
export * as MarketplaceNewOrderForSupplier from './marketplace-new-order-for-supplier';
export * as MarketplaceSupplierClaimIssued from './marketplace-supplier-claim-issued';
export * as MarketplaceOrderDeclinedBySupplier from './marketplace-order-declined-by-supplier';
export * as MarketplaceOrderRefusedAtBranch from './marketplace-order-refused-at-branch';
export * as MarketplaceSecurePartCharged from './marketplace-secure-part-charged';
export * as MarketplaceInvestPropertySubmitted from './marketplace-invest-property-submitted';
export * as MarketplaceInvestPropertyDecided from './marketplace-invest-property-decided';
export * as MarketplaceInvestReturned from './marketplace-invest-returned';
export * as MarketplaceNewSupplierRequest from './marketplace-new-supplier-request';
export * as MarketplaceOfferOnModeration from './marketplace-offer-on-moderation';
export * as MarketplaceOfferApproved from './marketplace-offer-approved';
export * as MarketplaceOfferRejected from './marketplace-offer-rejected';
export * as MarketplaceSupplierApproved from './marketplace-supplier-approved';
export * as MarketplaceAidPayoutConfirmed from './marketplace-aid-payout-confirmed';
export * as MarketplaceAidCouncilDecided from './marketplace-aid-council-decided';
export * as EdubridgeAccessGranted from './edubridge-access-granted';
export * as EdubridgeAccessExpiring from './edubridge-access-expiring';
export * as EdubridgeAccessNeedsAttention from './edubridge-access-needs-attention';
export * as EdubridgeRidCouncilApproved from './edubridge-rid-council-approved';
export * as CapitalPropertyStatementApproved from './capital-property-statement-approved';
export * as CapitalPropertyAccepted from './capital-property-accepted';
export * as CapitalProjectInvitationCreated from './capital-project-invitation-created';
export * as CapitalProjectInvitationDeclined from './capital-project-invitation-declined';
export * as CapitalProjectRoleAssigned from './capital-project-role-assigned';
export * as ExpenseAdvanceReportReminder from './expense-advance-report-reminder';
// Epic 14 — биллинговые оповещения пайщикам
export * as TrialEnding from './trial-ending';
export * as SubscriptionPaymentDue from './subscription-payment-due';
export * as SubscriptionPastDue from './subscription-past-due';
export * as SubscriptionSuspended from './subscription-suspended';
export * as PackageQuotaExceeded from './package-quota-exceeded';
export * as BillingBalanceLow from './billing-balance-low';
export * as BillingBalanceDepleted from './billing-balance-depleted';
export * as AccessRoleAssigned from './access-role-assigned';
export * as AccessRoleRevoked from './access-role-revoked';
export * as BirthdayGreeting from './birthday-greeting';
export * as InformationalMailing from './informational-mailing';

// Массив всех воркфлоу для автоматической регистрации
export const allWorkflows: WorkflowDefinition[] = [
  welcomeWorkflow,
  newAgendaItemWorkflow,
  agendaDiscussionDigestWorkflow,
  incomingTransferWorkflow,
  approvalRequestWorkflow,
  decisionApprovedWorkflow,
  paymentPaidWorkflow,
  paymentCancelledWorkflow,
  paymentRefundedWorkflow,
  meetInitialWorkflow,
  meetReminderStartWorkflow,
  meetStartedWorkflow,
  meetReminderEndWorkflow,
  meetRestartWorkflow,
  meetEndedWorkflow,
  approvalResponseWorkflow,
  newInitialPaymentRequestWorkflow,
  newDepositPaymentRequestWorkflow,
  resetKeyWorkflow,
  newDeviceLoginWorkflow,
  loginEmailCodeWorkflow,
  dataExportVerificationCodeWorkflow,
  securityEventWorkflow,
  inviteWorkflow,
  emailVerificationWorkflow,
  membershipExitConfirmationWorkflow,
  serverProvisionedWorkflow,
  decisionExpiredWorkflow,
  documentEditionAvailableWorkflow,
  documentApprovalDeclinedWorkflow,
  documentEditionReminderWorkflow,
  endorsementExpiringWorkflow,
  branchAuthorityExpiringWorkflow,
  chatcoopCalendarEventCreatedWorkflow,
  chatcoopCalendarEventUpdatedWorkflow,
  chatcoopInviteCreatedWorkflow,
  marketplaceAplSupplierSignRequestWorkflow,
  marketplaceAplReceptionCancelledBySupplierWorkflow,
  marketplaceCashierNewPaymentWorkflow,
  marketplaceSupplierPaymentConfirmedWorkflow,
  marketplaceSupplierPaymentDeclinedWorkflow,
  marketplaceOrderReadyWorkflow,
  marketplaceReviewInviteWorkflow,
  marketplaceIssuanceCloseReminderWorkflow,
  marketplaceIssuanceDecidedWorkflow,
  marketplaceReturnCouncilDecidedWorkflow,
  marketplaceReturnClaimSubmittedWorkflow,
  marketplaceReturnClaimDecidedWorkflow,
  marketplaceReturnClaimFinalizedWorkflow,
  marketplaceWriteoffDraftBuiltWorkflow,
  marketplaceWriteoffProposedWorkflow,
  marketplaceWriteoffAuthorizedWorkflow,
  marketplaceWriteoffExecutedWorkflow,
  marketplaceWriteoffRejectedWorkflow,
  marketplaceNewOrderForSupplierWorkflow,
  marketplaceSupplierClaimIssuedWorkflow,
  marketplaceOrderDeclinedBySupplierWorkflow,
  marketplaceOrderRefusedAtBranchWorkflow,
  marketplaceSecurePartChargedWorkflow,
  marketplaceInvestPropertySubmittedWorkflow,
  marketplaceInvestPropertyDecidedWorkflow,
  marketplaceInvestReturnedWorkflow,
  marketplaceNewSupplierRequestWorkflow,
  marketplaceOfferOnModerationWorkflow,
  marketplaceOfferApprovedWorkflow,
  marketplaceOfferRejectedWorkflow,
  marketplaceSupplierApprovedWorkflow,
  marketplaceAidPayoutConfirmedWorkflow,
  edubridgeAccessGrantedWorkflow,
  edubridgeAccessExpiringWorkflow,
  edubridgeAccessNeedsAttentionWorkflow,
  edubridgeRidCouncilApprovedWorkflow,
  capitalPropertyStatementApprovedWorkflow,
  capitalPropertyAcceptedWorkflow,
  capitalProjectInvitationCreatedWorkflow,
  capitalProjectInvitationDeclinedWorkflow,
  capitalProjectRoleAssignedWorkflow,
  marketplaceAidCouncilDecidedWorkflow,
  branchVotingStartedWorkflow,
  branchMeetingReminderWorkflow,
  branchTrustedRequestedWorkflow,
  branchTrustedResolvedWorkflow,
  expenseAdvanceReportReminderWorkflow,
  // Epic 14 — биллинговые оповещения пайщикам
  trialEndingWorkflow,
  subscriptionPaymentDueWorkflow,
  subscriptionPastDueWorkflow,
  subscriptionSuspendedWorkflow,
  packageQuotaExceededWorkflow,
  billingBalanceLowWorkflow,
  billingBalanceDepletedWorkflow,
  accessRoleAssignedWorkflow,
  accessRoleRevokedWorkflow,
  // Приложение «Поздравления»
  birthdayGreetingWorkflow,
  informationalMailingWorkflow,
  appRightsRequestedWorkflow,
  intercoopLinkStatusWorkflow,
];

// Экспортируем воркфлоу по ID для удобного доступа
export const workflowsById = allWorkflows.reduce((acc, workflow) => {
  acc[workflow.workflowId] = workflow;
  return acc;
}, {} as Record<string, WorkflowDefinition>);
export * as BranchVotingStarted from './branch-voting-started';
export * as BranchMeetingReminder from './branch-meeting-reminder';
export * as BranchTrustedRequested from './branch-trusted-requested';
export * as AppRightsRequested from './app-rights-requested';
export * as BranchTrustedResolved from './branch-trusted-resolved';
export * as IntercoopLinkStatus from './intercoop-link-status';
