import { defineStore } from 'pinia'
import { ref, Ref } from 'vue'
import { api } from '../api'
import { liveWindow } from 'src/shared/lib/realtime'
import type { IAccount, IAccounts, IGetAccounts } from '../types';

const namespace = 'accountStore';

/** Сортировка реестра — всё, кроме страницы и лимита: их задаёт окно дочитки. */
export type IAccountsSortOptions = Pick<NonNullable<IGetAccounts['options']>, 'sortBy' | 'sortOrder'>;

interface IAccountStore {
  account: Ref<IAccount | undefined>
  accounts: Ref<IAccounts>
  getAccount: (username: string) => Promise<IAccount | undefined>;
  fetchAccount: (username: string) => Promise<IAccount | undefined>;
  getAccounts: (data?: IGetAccounts) => Promise<IAccounts>;
  loadMoreAccounts: (data?: IGetAccounts) => Promise<IAccounts>;
  reloadLoadedAccounts: (
    filter: IGetAccounts['data'],
    sort: IAccountsSortOptions,
    pageSize: number,
  ) => Promise<IAccounts>;
  clearAccounts: () => void;
  deleteAccount: (username: string) => Promise<boolean>;
}

const emptyAccounts = (): IAccounts => ({
  items: [],
  totalCount: 0,
  totalPages: 0,
  currentPage: 1,
});

export const useAccountStore = defineStore(namespace, (): IAccountStore => {
  /**
   * Аккаунт ТЕКУЩЕГО пользователя. Слот один на всё приложение, поэтому класть
   * сюда чужой аккаунт нельзя: экраны и процессы читают его как «мой» (гейт
   * выбора кооперативного участка, страница «Мой участок»). Для чужих
   * аккаунтов — `fetchAccount`.
   */
  const account = ref<IAccount>()
  const accounts = ref<IAccounts>(emptyAccounts())

  const mergeAccounts = (existing: IAccount[], incoming: IAccount[]): IAccount[] => {
    const map = new Map(existing.map((item) => [item.username, item]));
    for (const item of incoming) map.set(item.username, item);
    return Array.from(map.values());
  };

  /** Загрузить аккаунт текущего пользователя и положить его в общий слот. */
  const getAccount = async (username: string): Promise<IAccount | undefined> => {
    account.value = await api.getAccount(username);
    return account.value
  };

  /**
   * Прочитать чужой аккаунт (реестры, журналы операций, резолв ФИО по
   * служебному имени) НЕ трогая слот текущего пользователя.
   */
  const fetchAccount = async (username: string): Promise<IAccount | undefined> => {
    return await api.getAccount(username);
  };

  const getAccounts = async (data?: IGetAccounts): Promise<IAccounts> => {
    accounts.value = await api.getAccounts(data);
    return accounts.value
  }

  /** Инкрементальная подгрузка следующей порции реестра («Загрузить ещё»). */
  const loadMoreAccounts = async (data?: IGetAccounts): Promise<IAccounts> => {
    const response = await api.getAccounts(data);
    accounts.value = {
      ...response,
      items: mergeAccounts(accounts.value.items, response.items),
    };
    return accounts.value;
  };

  /**
   * Перечитать все уже открытые порции одним запросом: новые пайщики встают
   * на своё место в сортировке, изменённые обновляются, удалённые удаляются из списка.
   */
  const reloadLoadedAccounts = async (
    filter: IGetAccounts['data'],
    sort: IAccountsSortOptions,
    pageSize: number,
  ): Promise<IAccounts> => {
    const window = liveWindow(accounts.value.currentPage, pageSize);
    const response = await api.getAccounts({
      data: filter,
      options: { ...sort, ...window.options },
    });
    accounts.value = {
      ...response,
      currentPage: window.pages,
      totalPages: Math.max(1, Math.ceil(response.totalCount / pageSize)),
    };
    return accounts.value;
  };

  const clearAccounts = (): void => {
    accounts.value = emptyAccounts();
  };

  const deleteAccount = async (username: string): Promise<boolean> => {
    const result = await api.deleteAccount(username);
    // Убираем удалённый аккаунт из локального реестра без перезапроса.
    accounts.value.items = accounts.value.items.filter((a) => a.username !== username);
    accounts.value.totalCount = Math.max(0, accounts.value.totalCount - 1);
    return result;
  }

  return {
    account,
    accounts,
    getAccount,
    fetchAccount,
    getAccounts,
    loadMoreAccounts,
    reloadLoadedAccounts,
    clearAccounts,
    deleteAccount
  }
})
