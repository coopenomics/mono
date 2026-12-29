import { Queries } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';

export type ICheckPermissionKeyInput = Queries.Documents.CheckPermissionKey.IInput['data'];
export type ICheckPermissionKeyOutput = Queries.Documents.CheckPermissionKey.IOutput['checkPermissionKey'];
export type IPermissionIndexStatusOutput =
  Queries.Documents.GetPermissionIndexStatus.IOutput['getPermissionIndexStatus'];

async function checkPermissionKey(data: ICheckPermissionKeyInput): Promise<ICheckPermissionKeyOutput> {
  const { [Queries.Documents.CheckPermissionKey.name]: result } = await client.Query(
    Queries.Documents.CheckPermissionKey.query,
    {
      variables: { data },
    }
  );
  return result;
}

async function getPermissionIndexStatus(): Promise<IPermissionIndexStatusOutput> {
  const { [Queries.Documents.GetPermissionIndexStatus.name]: result } = await client.Query(
    Queries.Documents.GetPermissionIndexStatus.query
  );
  return result;
}

export const documentVerifierApi = {
  checkPermissionKey,
  getPermissionIndexStatus,
};
