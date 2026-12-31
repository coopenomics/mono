import { Mutations, Queries } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';
import type {
  IFederationActionResult,
  IFederationClearingSummary,
  IFederationDiscoverPeerInput,
  IFederationDiscoveryResult,
  IFederationEnableAppInput,
  IFederationFinalizeReconciliationInput,
  IFederationGovernanceProposalInput,
  IFederationGovernanceSummary,
  IFederationGraph,
  IFederationInitiateReconciliationInput,
  IFederationLedgerEntriesPage,
  IFederationLedgerEntriesQueryInput,
  IFederationLink,
  IFederationLinksPage,
  IFederationLinksQueryInput,
  IFederationProposeLinkInput,
  IFederationReconcileActionResult,
  IFederationReconciliationsPage,
  IFederationReconciliationsQueryInput,
  IFederationRecordSettlementInput,
} from '../model/types';

async function loadGraph(): Promise<IFederationGraph> {
  const { [Queries.Federation.FederationGraph.name]: result } = await client.Query(
    Queries.Federation.FederationGraph.query,
  );
  return result;
}

async function loadLinks(variables?: IFederationLinksQueryInput): Promise<IFederationLinksPage> {
  const { [Queries.Federation.FederationLinks.name]: result } = await client.Query(
    Queries.Federation.FederationLinks.query,
    variables ? { variables } : undefined,
  );
  return result;
}

async function loadLink(edgeKey: string): Promise<IFederationLink | null | undefined> {
  const { [Queries.Federation.FederationLink.name]: result } = await client.Query(
    Queries.Federation.FederationLink.query,
    { variables: { data: { edgeKey } } },
  );
  return result;
}

async function discoverPeer(
  data: IFederationDiscoverPeerInput,
): Promise<IFederationDiscoveryResult> {
  const { [Queries.Federation.FederationDiscoverPeer.name]: result } = await client.Query(
    Queries.Federation.FederationDiscoverPeer.query,
    { variables: { data } },
  );
  return result;
}

async function loadGovernanceSummary(edgeKey: string): Promise<IFederationGovernanceSummary> {
  const { [Queries.Federation.FederationGovernanceSummary.name]: result } = await client.Query(
    Queries.Federation.FederationGovernanceSummary.query,
    { variables: { data: { edgeKey } } },
  );
  return result;
}

async function loadClearingSummary(edgeKey: string): Promise<IFederationClearingSummary> {
  const { [Queries.Federation.FederationClearingSummary.name]: result } = await client.Query(
    Queries.Federation.FederationClearingSummary.query,
    { variables: { data: { edgeKey } } },
  );
  return result;
}

async function loadLedgerEntries(
  variables: IFederationLedgerEntriesQueryInput,
): Promise<IFederationLedgerEntriesPage> {
  const { [Queries.Federation.FederationLedgerEntries.name]: result } = await client.Query(
    Queries.Federation.FederationLedgerEntries.query,
    { variables },
  );
  return result;
}

async function loadReconciliations(
  variables: IFederationReconciliationsQueryInput,
): Promise<IFederationReconciliationsPage> {
  const { [Queries.Federation.FederationReconciliations.name]: result } = await client.Query(
    Queries.Federation.FederationReconciliations.query,
    { variables },
  );
  return result;
}

async function proposeLink(data: IFederationProposeLinkInput): Promise<IFederationActionResult> {
  const { [Mutations.Federation.ProposeLink.name]: result } = await client.Mutation(
    Mutations.Federation.ProposeLink.mutation,
    { variables: { data } },
  );
  return result;
}

async function enableApp(data: IFederationEnableAppInput): Promise<IFederationActionResult> {
  const { [Mutations.Federation.EnableApp.name]: result } = await client.Mutation(
    Mutations.Federation.EnableApp.mutation,
    { variables: { data } },
  );
  return result;
}

async function proposePause(
  data: IFederationGovernanceProposalInput,
): Promise<IFederationActionResult> {
  const { [Mutations.Federation.ProposePause.name]: result } = await client.Mutation(
    Mutations.Federation.ProposePause.mutation,
    { variables: { data } },
  );
  return result;
}

async function proposeResume(
  data: IFederationGovernanceProposalInput,
): Promise<IFederationActionResult> {
  const { [Mutations.Federation.ProposeResume.name]: result } = await client.Mutation(
    Mutations.Federation.ProposeResume.mutation,
    { variables: { data } },
  );
  return result;
}

async function proposeSuspend(
  data: IFederationGovernanceProposalInput,
): Promise<IFederationActionResult> {
  const { [Mutations.Federation.ProposeSuspend.name]: result } = await client.Mutation(
    Mutations.Federation.ProposeSuspend.mutation,
    { variables: { data } },
  );
  return result;
}

async function closeLink(edgeKey: string): Promise<IFederationActionResult> {
  const { [Mutations.Federation.CloseLink.name]: result } = await client.Mutation(
    Mutations.Federation.CloseLink.mutation,
    { variables: { data: { edgeKey } } },
  );
  return result;
}

async function recheckAttestation(edgeKey: string): Promise<IFederationActionResult> {
  const { [Mutations.Federation.RecheckAttestation.name]: result } = await client.Mutation(
    Mutations.Federation.RecheckAttestation.mutation,
    { variables: { data: { edgeKey } } },
  );
  return result;
}

async function initiateReconciliation(
  data: IFederationInitiateReconciliationInput,
): Promise<IFederationReconcileActionResult> {
  const { [Mutations.Federation.InitiateReconciliation.name]: result } = await client.Mutation(
    Mutations.Federation.InitiateReconciliation.mutation,
    { variables: { data } },
  );
  return result;
}

async function finalizeReconciliation(
  data: IFederationFinalizeReconciliationInput,
): Promise<IFederationReconcileActionResult> {
  const { [Mutations.Federation.FinalizeReconciliation.name]: result } = await client.Mutation(
    Mutations.Federation.FinalizeReconciliation.mutation,
    { variables: { data } },
  );
  return result;
}

async function recordBankSettlement(
  data: IFederationRecordSettlementInput,
): Promise<IFederationReconcileActionResult> {
  const { [Mutations.Federation.RecordBankSettlement.name]: result } = await client.Mutation(
    Mutations.Federation.RecordBankSettlement.mutation,
    { variables: { data } },
  );
  return result;
}

export const federationApi = {
  loadGraph,
  loadLinks,
  loadLink,
  discoverPeer,
  loadGovernanceSummary,
  loadClearingSummary,
  loadLedgerEntries,
  loadReconciliations,
  proposeLink,
  enableApp,
  proposePause,
  proposeResume,
  proposeSuspend,
  closeLink,
  recheckAttestation,
  initiateReconciliation,
  finalizeReconciliation,
  recordBankSettlement,
};
