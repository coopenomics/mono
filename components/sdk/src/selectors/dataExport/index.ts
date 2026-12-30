import { Selector } from '../../zeus/index'

export const dataExportConfigSelector = Selector('DataExportConfig')({
  verificationAvailable: true,
  verificationMethod: true,
  maskedEmail: true,
  attachmentsAvailable: true,
  fileTtlSeconds: true,
  downloadTokenTtlSeconds: true,
  availableSections: true,
})

export const dataExportChallengeSelector = Selector('DataExportChallenge')({
  challengeToken: true,
  method: true,
  maskedEmail: true,
  expiresSeconds: true,
  cooldownSeconds: true,
})

export const dataExportSummarySelector = Selector('DataExportSummary')({
  totalRows: true,
  pdfCount: true,
  attachmentCount: true,
  warningCount: true,
})

export const dataExportJobSelector = Selector('DataExportJob')({
  id: true,
  createdByUsername: true,
  sections: true,
  tableFormat: true,
  includeDocumentFiles: true,
  includeAttachments: true,
  dateFrom: true,
  dateTo: true,
  verificationMethod: true,
  status: true,
  progressPercent: true,
  progressMessage: true,
  fileName: true,
  sizeBytes: true,
  checksumSha256: true,
  summary: dataExportSummarySelector,
  errorCode: true,
  errorMessage: true,
  downloadCount: true,
  lastDownloadedAt: true,
  startedAt: true,
  completedAt: true,
  expiresAt: true,
  createdAt: true,
})

export const paginatedDataExportJobsSelector = Selector('PaginatedDataExportJobsPaginationResult')({
  items: dataExportJobSelector,
  totalCount: true,
  totalPages: true,
  currentPage: true,
})

export const dataExportDownloadTokenSelector = Selector('DataExportDownloadToken')({
  downloadPath: true,
  downloadUrl: true,
  expiresSeconds: true,
})
