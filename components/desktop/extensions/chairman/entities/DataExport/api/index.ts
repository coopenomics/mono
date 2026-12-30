import { client } from 'src/shared/api/client';
import { Mutations, Queries } from '@coopenomics/sdk';
import type {
  IConfirmDataExportInput,
  IDataExportChallenge,
  IDataExportConfig,
  IDataExportDownloadToken,
  IDataExportJob,
  IDataExportJobsInput,
  IDataExportJobsPage,
  IRequestDataExportChallengeInput,
  IResendDataExportChallengeInput,
} from '../model';

async function loadConfig(): Promise<IDataExportConfig> {
  const { [Queries.DataExport.GetConfig.name]: output } = await client.Query(
    Queries.DataExport.GetConfig.query,
  );
  return output;
}

async function loadJobs(variables?: IDataExportJobsInput): Promise<IDataExportJobsPage> {
  const { [Queries.DataExport.GetJobs.name]: output } = await client.Query(
    Queries.DataExport.GetJobs.query,
    { variables },
  );
  return output;
}

async function requestChallenge(data: IRequestDataExportChallengeInput): Promise<IDataExportChallenge> {
  const { [Mutations.DataExport.RequestChallenge.name]: output } = await client.Mutation(
    Mutations.DataExport.RequestChallenge.mutation,
    { variables: { data } },
  );
  return output;
}

async function resendChallengeCode(data: IResendDataExportChallengeInput): Promise<IDataExportChallenge> {
  const { [Mutations.DataExport.ResendChallengeCode.name]: output } = await client.Mutation(
    Mutations.DataExport.ResendChallengeCode.mutation,
    { variables: { data } },
  );
  return output;
}

async function confirmExport(data: IConfirmDataExportInput): Promise<IDataExportJob> {
  const { [Mutations.DataExport.ConfirmExport.name]: output } = await client.Mutation(
    Mutations.DataExport.ConfirmExport.mutation,
    { variables: { data } },
  );
  return output;
}

async function issueDownloadToken(jobId: string): Promise<IDataExportDownloadToken> {
  const { [Mutations.DataExport.IssueDownloadToken.name]: output } = await client.Mutation(
    Mutations.DataExport.IssueDownloadToken.mutation,
    { variables: { jobId } },
  );
  return output;
}

async function deleteJob(jobId: string): Promise<IDataExportJob> {
  const { [Mutations.DataExport.DeleteJob.name]: output } = await client.Mutation(
    Mutations.DataExport.DeleteJob.mutation,
    { variables: { jobId } },
  );
  return output;
}

export const api = {
  loadConfig,
  loadJobs,
  requestChallenge,
  resendChallengeCode,
  confirmExport,
  issueDownloadToken,
  deleteJob,
};
