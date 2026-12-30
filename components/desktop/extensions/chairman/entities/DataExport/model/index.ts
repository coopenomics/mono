import type { Mutations, Queries } from '@coopenomics/sdk';

export type IDataExportConfig = Queries.DataExport.GetConfig.IOutput[typeof Queries.DataExport.GetConfig.name];
export type IDataExportJobsInput = Queries.DataExport.GetJobs.IInput;
export type IDataExportJobsPage = Queries.DataExport.GetJobs.IOutput[typeof Queries.DataExport.GetJobs.name];
export type IDataExportJob = IDataExportJobsPage['items'][number];

export type IRequestDataExportChallengeInput = Mutations.DataExport.RequestChallenge.IInput['data'];
export type IDataExportChallenge =
  Mutations.DataExport.RequestChallenge.IOutput[typeof Mutations.DataExport.RequestChallenge.name];

export type IResendDataExportChallengeInput = Mutations.DataExport.ResendChallengeCode.IInput['data'];
export type IConfirmDataExportInput = Mutations.DataExport.ConfirmExport.IInput['data'];
export type IDataExportDownloadToken =
  Mutations.DataExport.IssueDownloadToken.IOutput[typeof Mutations.DataExport.IssueDownloadToken.name];
