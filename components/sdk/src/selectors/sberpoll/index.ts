import { Selector } from '../../zeus/index'

export const sberpollStatusSelector = Selector('SberpollStatus')({
  configured: true,
  env: true,
  accountNumber: true,
  pollIntervalMinutes: true,
  hasClientId: true,
  hasClientSecret: true,
  hasCertificate: true,
  hasAccessToken: true,
  hasRefreshToken: true,
  hasExcessiveScopes: true,
  tokenScope: true,
  accessTokenExpiresAt: true,
  refreshTokenExpiresAt: true,
  certificateSubjectCn: true,
  p12ExpiresAt: true,
  certificateAlertLevel: true,
  clientSecretRotatedAt: true,
  lastSuccessAt: true,
  lastFullReconcileDate: true,
  lastErrorCode: true,
  lastErrorAt: true,
  consecutiveFailures: true,
  lastSyncMode: true,
  lastSyncStatementDate: true,
  lastSyncPagesFetched: true,
  lastSyncTransactionsSeen: true,
  lastSyncCreditProcessed: true,
  lastSyncDebitSkipped: true,
  lastSyncMatchedCount: true,
  lastSyncUnmatchedCount: true,
  lastSyncDuplicateCount: true,
  openUnmatchedCount: true,
})

export const sberpollUnmatchedTransactionSelector = Selector('SberpollUnmatchedTransaction')({
  id: true,
  operationId: true,
  accountNumber: true,
  transactionDate: true,
  amount: true,
  currency: true,
  payerInn: true,
  payerName: true,
  paymentPurpose: true,
  extractedMarker: true,
  reasonCode: true,
  candidatePaymentId: true,
  status: true,
  resolvedBy: true,
  resolvedAt: true,
  createdAt: true,
})

export const paginatedSberpollUnmatchedSelector = Selector('PaginatedSberpollUnmatchedTransactions')({
  items: sberpollUnmatchedTransactionSelector,
  totalCount: true,
  totalPages: true,
  currentPage: true,
})

export const sberpollTestConnectionResultSelector = Selector('SberpollTestConnectionResult')({
  ok: true,
  accountNumber: true,
  transactionsSampleCount: true,
  errorCode: true,
  message: true,
})

export const sberpollSyncResultSelector = Selector('SberpollSyncResult')({
  skipped: true,
  mode: true,
  statementDate: true,
  pagesFetched: true,
  transactionsSeen: true,
  creditProcessed: true,
  matchedCount: true,
  unmatchedCount: true,
  duplicateCount: true,
  debitSkippedCount: true,
})

export const sberpollOAuthUrlSelector = Selector('SberpollOAuthUrl')({
  authorizeUrl: true,
  redirectUri: true,
})
