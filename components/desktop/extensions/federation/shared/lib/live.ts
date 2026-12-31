import { IntercoopContract } from 'cooptypes';
import { liveTable, type ChainTableRef } from 'src/shared/lib/realtime';

/**
 * Единый список таблиц цепи и контроллера, изменения которых реактивно
 * обновляют экраны рабочего стола «Федерация» через `useLiveReload`.
 */
export const FEDERATION_LIVE_TABLES: ChainTableRef[] = [
  liveTable(IntercoopContract, IntercoopContract.Tables.Links),
  { code: 'core', table: 'intercoop_links' },
  { code: 'core', table: 'intercoop_graph_state' },
  { code: 'core', table: 'intercoop_reconciliations' },
  { code: 'core', table: 'intercoop_ledger_entries' },
  { code: 'core', table: 'intercoop_holds' },
];
