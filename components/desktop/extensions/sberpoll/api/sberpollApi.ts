import { Mutations, Queries } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';
import type {
  ICompleteSberpollOAuthInput,
  IConfigureSberpollCredentialsInput,
  ICreateSberpollOAuthUrlInput,
  IGetSberpollUnmatchedInput,
  IResolveSberpollUnmatchedInput,
  ISberpollOAuthUrl,
  ISberpollStatus,
  ISberpollSyncResult,
  ISberpollTestConnectionResult,
  ISberpollUnmatchedItem,
  ISberpollUnmatchedPage,
  ITriggerSberpollSyncInput,
  IUploadSberpollCertificateInput,
} from '../model/types';

async function loadStatus(): Promise<ISberpollStatus> {
  const { [Queries.Sberpoll.SberpollStatus.name]: result } = await client.Query(
    Queries.Sberpoll.SberpollStatus.query,
  );
  return result;
}

async function loadUnmatchedTransactions(
  variables: IGetSberpollUnmatchedInput,
): Promise<ISberpollUnmatchedPage> {
  const { [Queries.Sberpoll.SberpollUnmatchedTransactions.name]: result } = await client.Query(
    Queries.Sberpoll.SberpollUnmatchedTransactions.query,
    { variables },
  );
  return result;
}

async function configureCredentials(
  data: IConfigureSberpollCredentialsInput,
): Promise<ISberpollStatus> {
  const { [Mutations.Sberpoll.ConfigureCredentials.name]: result } = await client.Mutation(
    Mutations.Sberpoll.ConfigureCredentials.mutation,
    { variables: { data } },
  );
  return result;
}

async function uploadCertificate(
  data: IUploadSberpollCertificateInput,
): Promise<ISberpollStatus> {
  const { [Mutations.Sberpoll.UploadCertificate.name]: result } = await client.Mutation(
    Mutations.Sberpoll.UploadCertificate.mutation,
    { variables: { data } },
  );
  return result;
}

async function createOAuthUrl(
  data: ICreateSberpollOAuthUrlInput,
): Promise<ISberpollOAuthUrl> {
  const { [Mutations.Sberpoll.CreateOAuthUrl.name]: result } = await client.Mutation(
    Mutations.Sberpoll.CreateOAuthUrl.mutation,
    { variables: { data } },
  );
  return result;
}

async function completeOAuth(
  data: ICompleteSberpollOAuthInput,
): Promise<ISberpollStatus> {
  const { [Mutations.Sberpoll.CompleteOAuth.name]: result } = await client.Mutation(
    Mutations.Sberpoll.CompleteOAuth.mutation,
    { variables: { data } },
  );
  return result;
}

async function testConnection(): Promise<ISberpollTestConnectionResult> {
  const { [Mutations.Sberpoll.TestConnection.name]: result } = await client.Mutation(
    Mutations.Sberpoll.TestConnection.mutation,
  );
  return result;
}

async function triggerSync(data?: ITriggerSberpollSyncInput): Promise<ISberpollSyncResult> {
  const { [Mutations.Sberpoll.TriggerSync.name]: result } = await client.Mutation(
    Mutations.Sberpoll.TriggerSync.mutation,
    data ? { variables: { data } } : undefined,
  );
  return result;
}

async function resolveUnmatchedTransaction(
  data: IResolveSberpollUnmatchedInput,
): Promise<ISberpollUnmatchedItem> {
  const { [Mutations.Sberpoll.ResolveUnmatchedTransaction.name]: result } = await client.Mutation(
    Mutations.Sberpoll.ResolveUnmatchedTransaction.mutation,
    { variables: { data } },
  );
  return result;
}

export const sberpollApi = {
  loadStatus,
  loadUnmatchedTransactions,
  configureCredentials,
  uploadCertificate,
  createOAuthUrl,
  completeOAuth,
  testConnection,
  triggerSync,
  resolveUnmatchedTransaction,
};
