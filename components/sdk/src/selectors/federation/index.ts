import { Selector } from '../../zeus/index'

export const federationOrgMetaSelector = Selector('FederationOrgMeta')({
  fullName: true,
  shortName: true,
  inn: true,
  ogrn: true,
  jurisdiction: true,
})

export const federationAppDescriptorSelector = Selector('FederationAppDescriptor')({
  app: true,
  dtoVersions: true,
})

export const federationDiscoveryResultSelector = Selector('FederationDiscoveryResult')({
  chainId: true,
  account: true,
  publicRpcUrl: true,
  endpointUrl: true,
  protocolMin: true,
  protocolMax: true,
  manifestMode: true,
  manifestHash: true,
  apps: federationAppDescriptorSelector,
  organization: federationOrgMetaSelector,
  level1Attested: true,
  attestationReasonCode: true,
  mutualMembership: true,
  peerIsMemberLocally: true,
  localIsMemberAtPeer: true,
  sameChain: true,
})

export const federationLinkSelector = Selector('FederationLink')({
  edgeKey: true,
  linkId: true,
  coopname: true,
  peerChainId: true,
  peerAccount: true,
  status: true,
  manifestMode: true,
  manifestHash: true,
  protocolMin: true,
  protocolMax: true,
  outboundBalance: true,
  inboundBalance: true,
  openBalanceLimit: true,
  decayedClearingVol: true,
  currentClearingWeight: true,
  decayUpdatedAt: true,
  ledgerChainHash: true,
  ledgerSeq: true,
  lastReconcileHash: true,
  lastReconcileAt: true,
  enabledApps: true,
  endpointUrl: true,
  peerRpcUrl: true,
  degradedReason: true,
  peerOrgMeta: federationOrgMetaSelector,
  lastAttestedAt: true,
  unreachableSince: true,
  lagSeconds: true,
  activeHoldsCount: true,
  hasLedgerMismatch: true,
})

export const paginatedFederationLinksSelector = Selector('PaginatedFederationLinksPaginationResult')({
  items: federationLinkSelector,
  totalCount: true,
  totalPages: true,
  currentPage: true,
})

export const federationGraphNeighborSelector = Selector('FederationGraphNeighbor')({
  peerChainId: true,
  peerAccount: true,
  status: true,
  apps: true,
})

export const federationGraphNodeSelector = Selector('FederationGraphNode')({
  nodeId: true,
  chainId: true,
  account: true,
  isLocal: true,
  shortName: true,
  seq: true,
  announcedAt: true,
  neighbors: federationGraphNeighborSelector,
})

export const federationGraphEdgeSelector = Selector('FederationGraphEdge')({
  id: true,
  sourceNodeId: true,
  targetNodeId: true,
  edgeKey: true,
  status: true,
  enabledApps: true,
  lagSeconds: true,
  protocolRange: true,
  openBalanceLimit: true,
  outboundBalance: true,
  inboundBalance: true,
  clearingWeight: true,
  isDirect: true,
  degradedReason: true,
})

export const federationGraphSelector = Selector('FederationGraph')({
  localNodeId: true,
  localChainId: true,
  localAccount: true,
  totalNodes: true,
  activeLinksCount: true,
  degradedLinksCount: true,
  pausedLinksCount: true,
  suspendedLinksCount: true,
  totalActiveHolds: true,
  nodes: federationGraphNodeSelector,
  edges: federationGraphEdgeSelector,
})

export const federationGovernanceSummarySelector = Selector('FederationGovernanceSummary')({
  edgeKey: true,
  status: true,
  activeHoldsCount: true,
  outboundBalance: true,
  inboundBalance: true,
  netBalance: true,
  unit: true,
  hasUnresolvedMismatch: true,
  canCloseLink: true,
})

export const federationLedgerEntrySelector = Selector('FederationLedgerEntry')({
  edgeKey: true,
  seq: true,
  direction: true,
  app: true,
  amount: true,
  unit: true,
  opRef: true,
  docHash: true,
  ledgerChainHash: true,
  reconcilePeriodId: true,
  blockNum: true,
  trxId: true,
  createdAt: true,
})

export const paginatedFederationLedgerEntriesSelector = Selector('PaginatedFederationLedgerEntriesPaginationResult')({
  items: federationLedgerEntrySelector,
  totalCount: true,
  totalPages: true,
  currentPage: true,
})

export const federationReconciliationSelector = Selector('FederationReconciliation')({
  id: true,
  edgeKey: true,
  periodId: true,
  status: true,
  fromSeq: true,
  toSeq: true,
  expectedLedgerHash: true,
  reconcileActHash: true,
  outboundTotal: true,
  inboundTotal: true,
  netAmount: true,
  unit: true,
  settlementReference: true,
  settledAt: true,
  createdAt: true,
  updatedAt: true,
})

export const paginatedFederationReconciliationsSelector = Selector('PaginatedFederationReconciliationsPaginationResult')({
  items: federationReconciliationSelector,
  totalCount: true,
  totalPages: true,
  currentPage: true,
})

export const federationClearingSummarySelector = Selector('FederationClearingSummary')({
  edgeKey: true,
  peerChainId: true,
  peerAccount: true,
  unit: true,
  limitMode: true,
  outboundBalance: true,
  inboundBalance: true,
  openBalanceLimit: true,
  availableOutboundLimit: true,
  clearingWeight: true,
  ledgerSeq: true,
  ledgerChainHash: true,
  hasUnresolvedMismatch: true,
  offsetAmount: true,
  netAmount: true,
  netDirection: true,
  activeHoldsCount: true,
})

export const federationActionResultSelector = Selector('FederationActionResult')({
  edgeKey: true,
  status: true,
  transactionId: true,
  message: true,
})

export const federationReconcileActionResultSelector = Selector('FederationReconcileActionResult')({
  edgeKey: true,
  periodId: true,
  status: true,
  reconcileActHash: true,
  peerAccepted: true,
})
