import type { Mutations, Queries } from '@coopenomics/sdk';

export type IFederationGraph =
  Queries.Federation.FederationGraph.IOutput[typeof Queries.Federation.FederationGraph.name];

export type IFederationGraphNode = IFederationGraph['nodes'][number];
export type IFederationGraphEdge = IFederationGraph['edges'][number];

export type IFederationLinksPage =
  Queries.Federation.FederationLinks.IOutput[typeof Queries.Federation.FederationLinks.name];

export type IFederationLink = IFederationLinksPage['items'][number];

export type IFederationLinksQueryInput = Queries.Federation.FederationLinks.IInput;

export type IFederationDiscoveryResult =
  Queries.Federation.FederationDiscoverPeer.IOutput[typeof Queries.Federation.FederationDiscoverPeer.name];

export type IFederationDiscoverPeerInput =
  Queries.Federation.FederationDiscoverPeer.IInput['data'];

export type IFederationGovernanceSummary =
  Queries.Federation.FederationGovernanceSummary.IOutput[typeof Queries.Federation.FederationGovernanceSummary.name];

export type IFederationClearingSummary =
  Queries.Federation.FederationClearingSummary.IOutput[typeof Queries.Federation.FederationClearingSummary.name];

export type IFederationLedgerEntriesPage =
  Queries.Federation.FederationLedgerEntries.IOutput[typeof Queries.Federation.FederationLedgerEntries.name];

export type IFederationLedgerEntry = IFederationLedgerEntriesPage['items'][number];
export type IFederationLedgerEntriesQueryInput = Queries.Federation.FederationLedgerEntries.IInput;

export type IFederationReconciliationsPage =
  Queries.Federation.FederationReconciliations.IOutput[typeof Queries.Federation.FederationReconciliations.name];

export type IFederationReconciliation = IFederationReconciliationsPage['items'][number];
export type IFederationReconciliationsQueryInput =
  Queries.Federation.FederationReconciliations.IInput;

export type IFederationProposeLinkInput = Mutations.Federation.ProposeLink.IInput['data'];
export type IFederationEnableAppInput = Mutations.Federation.EnableApp.IInput['data'];
export type IFederationGovernanceProposalInput = Mutations.Federation.ProposePause.IInput['data'];
export type IFederationInitiateReconciliationInput =
  Mutations.Federation.InitiateReconciliation.IInput['data'];
export type IFederationFinalizeReconciliationInput =
  Mutations.Federation.FinalizeReconciliation.IInput['data'];
export type IFederationRecordSettlementInput =
  Mutations.Federation.RecordBankSettlement.IInput['data'];

export type IFederationActionResult =
  Mutations.Federation.ProposeLink.IOutput[typeof Mutations.Federation.ProposeLink.name];

export type IFederationReconcileActionResult =
  Mutations.Federation.InitiateReconciliation.IOutput[typeof Mutations.Federation.InitiateReconciliation.name];
