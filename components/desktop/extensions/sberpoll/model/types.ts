import type { Mutations, Queries } from '@coopenomics/sdk';

export type ISberpollStatus =
  Queries.Sberpoll.SberpollStatus.IOutput[typeof Queries.Sberpoll.SberpollStatus.name];

export type ISberpollUnmatchedPage =
  Queries.Sberpoll.SberpollUnmatchedTransactions.IOutput[typeof Queries.Sberpoll.SberpollUnmatchedTransactions.name];

export type ISberpollUnmatchedItem = ISberpollUnmatchedPage['items'][number];

export type IGetSberpollUnmatchedInput = Queries.Sberpoll.SberpollUnmatchedTransactions.IInput;

export type IConfigureSberpollCredentialsInput =
  Mutations.Sberpoll.ConfigureCredentials.IInput['data'];

export type IUploadSberpollCertificateInput =
  Mutations.Sberpoll.UploadCertificate.IInput['data'];

export type ITriggerSberpollSyncInput =
  NonNullable<Mutations.Sberpoll.TriggerSync.IInput['data']>;

export type IResolveSberpollUnmatchedInput =
  Mutations.Sberpoll.ResolveUnmatchedTransaction.IInput['data'];

export type ISberpollTestConnectionResult =
  Mutations.Sberpoll.TestConnection.IOutput[typeof Mutations.Sberpoll.TestConnection.name];

export type ISberpollSyncResult =
  Mutations.Sberpoll.TriggerSync.IOutput[typeof Mutations.Sberpoll.TriggerSync.name];
