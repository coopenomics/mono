import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { Queries, Zeus } from '@coopenomics/sdk';
import { api } from 'src/entities/Extension/api';
import { useNetworkMode } from 'src/entities/System/model';

export type CatalogApp = Queries.Extensions.AppsCatalogRemotePackages.IOutput[
  typeof Queries.Extensions.AppsCatalogRemotePackages.name
][number];

export type CatalogAppSubscription = NonNullable<CatalogApp['subscription']>;

/** Права ядра приложения на узле: что просит версия, что разрешено, что ждёт согласия. */
export type CatalogAppRights = Queries.Extensions.CatalogAppRights.IOutput[
  typeof Queries.Extensions.CatalogAppRights.name
];

/** О приложении: страница (CATALOG.md), шаги после установки (INSTALL.md) и издатель (487-42). */
export type CatalogAppAbout = Queries.Extensions.AppsCatalogPackageAbout.IOutput[
  typeof Queries.Extensions.AppsCatalogPackageAbout.name
];

/** Набор прав ядра: порты и действия цепи. */
export interface CatalogAppRightsSet {
  ports: string[];
  chainActions: string[];
}

const NO_RIGHTS: CatalogAppRightsSet = { ports: [], chainActions: [] };

/**
 * Права, на которые председатель ещё не ответил: то, что просит действующая
 * версия, сверх согласованного. Перечень версии недоступен — берётся запрос,
 * который записало ядро при отказе в ключе.
 */
export function neededRights(rights: CatalogAppRights | undefined): CatalogAppRightsSet {
  if (!rights) return NO_RIGHTS;
  const want = rights.requested ?? rights.pending ?? NO_RIGHTS;
  return {
    ports: want.ports.filter((port) => !rights.granted.ports.includes(port)),
    chainActions: want.chainActions.filter((action) => !rights.granted.chainActions.includes(action)),
  };
}

/**
 * Приложение ждёт согласия председателя на права ядра. Автоприём новых прав
 * включён и первое согласие дано — узел расширяет согласие сам при установке
 * версии (`AppRightsConsentService.admit`), председателя не спрашивают (487-37,
 * слово владельца 28.11.2026, повторено 09.12.2026). Без этой проверки
 * страница приложения показывала «Разрешить и обновить», хотя узел не ждал ответа.
 * Первая установка (согласия ещё нет) по-прежнему ждёт председателя.
 */
export const awaitsConsent = (rights: CatalogAppRights | undefined): boolean => {
  if (rights?.autoAccept && rights.consentedBy) return false;
  const needed = neededRights(rights);
  return needed.ports.length + needed.chainActions.length > 0;
};

/** Имя приложения каталога в маршруте: пакет `@scope/name` приходит как есть. */
export const isCatalogAppName = (name: unknown): boolean => typeof name === 'string' && name.startsWith('@');

/**
 * Отменённая подписка дорабатывает оплаченный или пробный период (слово
 * владельца 29.11.2026): до срока оплаты приложение работает, деньги не
 * возвращаются. Подписка без первого списания и бесплатная периода не имеют.
 */
export const runsAfterCancel = (s: CatalogAppSubscription | null | undefined): boolean =>
  !!s &&
  s.status === Zeus.ProviderAppSubscriptionStatus.CANCELLED &&
  (s.isTrial || (s.amountPerPeriod > 0 && new Date(s.expiresAt).getTime() > new Date(s.startedAt).getTime())) &&
  new Date(s.expiresAt).getTime() > Date.now();

/** Подписка действует: приложение доступно кооперативу, в том числе отменённое до конца периода. */
export const isLiveSubscription = (s: CatalogAppSubscription | null | undefined): boolean =>
  !!s &&
  (s.status === Zeus.ProviderAppSubscriptionStatus.ACTIVE ||
    s.status === Zeus.ProviderAppSubscriptionStatus.TRIAL ||
    runsAfterCancel(s));

/**
 * Подписка ждёт первого списания: оплата вперёд (28.11.2026), срок оплаты у
 * провайдера стоит в моменте старта, пока хаб оператора не спишет первый
 * месяц. Пробная подписка первого списания не ждёт.
 */
export const awaitsFirstPayment = (s: CatalogAppSubscription | null | undefined): boolean =>
  !!s && !s.isTrial && new Date(s.expiresAt).getTime() <= new Date(s.startedAt).getTime();

/**
 * Права ядра приложений по пакету: страница приложения и ход установки читают
 * одно состояние. После согласия и переключателя витрина перечитывается:
 * пометка «Ждёт согласия» меняется вместе с правами.
 */
function useRightsState(reloadApps: () => Promise<void>) {
  const rights = ref<Record<string, CatalogAppRights>>({});

  function rightsOf(packageId: string): CatalogAppRights | undefined {
    return rights.value[packageId];
  }

  async function loadRights(packageId: string): Promise<void> {
    rights.value = { ...rights.value, [packageId]: await api.loadCatalogAppRights(packageId) };
  }

  /** Председатель согласился с правами: ядро выдаёт ключ, узел ставит версию ближайшим опросом. */
  async function grantRights(packageId: string, set: CatalogAppRightsSet): Promise<void> {
    const fresh = await api.grantCatalogAppRights({ packageId, ports: set.ports, chainActions: set.chainActions });
    rights.value = { ...rights.value, [packageId]: fresh };
    await reloadApps();
  }

  async function setRightsAutoAccept(packageId: string, enabled: boolean): Promise<void> {
    const fresh = await api.setCatalogAppRightsAutoAccept({ packageId, enabled });
    rights.value = { ...rights.value, [packageId]: fresh };
    await reloadApps();
  }

  return { rightsOf, loadRights, grantRights, setRightsAutoAccept };
}

/**
 * Действия над приложением на узле: переключатель и «Обновить сейчас». После
 * действия витрина перечитывается; шаги установки страница получает по ленте узла.
 */
function useNodeActions(reloadApps: () => Promise<void>) {
  async function setEnabled(packageId: string, enabled: boolean): Promise<void> {
    await api.setCatalogAppEnabled({ packageId, enabled });
    await reloadApps();
  }

  /** «Обновить сейчас»: узел сверяет версию с каталогом и устанавливает новую. */
  async function requestUpdate(packageId: string): Promise<void> {
    await api.updateCatalogApp({ packageId });
    await reloadApps();
  }

  return { setEnabled, requestUpdate };
}

/** О приложении — тексты действующей версии по пакету; страница читает их при открытии. */
function useAboutState() {
  const abouts = ref<Record<string, CatalogAppAbout>>({});
  function aboutOf(packageId: string): CatalogAppAbout | undefined {
    return abouts.value[packageId];
  }
  async function loadAbout(packageId: string): Promise<void> {
    abouts.value = { ...abouts.value, [packageId]: await api.loadCatalogAppAbout(packageId) };
  }
  return { aboutOf, loadAbout };
}

/**
 * Приложения каталога на этом узле: цена и пробный срок у провайдера,
 * подписка кооператива, получен ли фронт и включено ли приложение.
 * Один список читают витрина, страница приложения и список установленных.
 */
export const useCatalogAppStore = defineStore('catalogAppStore', () => {
  const apps = ref<CatalogApp[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  const error = ref<string | null>(null);

  // Одиночный запуск: связи с провайдером подключения нет — каталога
  // приложений у узла нет, доступны встроенные приложения. Запрос к узлу не
  // делается: он ответил бы отказом «цены недоступны» (28.11.2026).
  const { hasProvider } = useNetworkMode();

  async function load(): Promise<void> {
    if (!hasProvider.value) {
      apps.value = [];
      error.value = null;
      loaded.value = true;
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      apps.value = await api.loadAppsCatalogRemotePackages(1, 50);
      loaded.value = true;
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
      apps.value = [];
    } finally {
      loading.value = false;
    }
  }

  const byName = computed(() => new Map(apps.value.map((a) => [a.packageId, a])));

  function find(packageId: string): CatalogApp | undefined {
    return byName.value.get(packageId);
  }

  async function subscribe(packageId: string) {
    const result = await api.subscribePackage({ packageId });
    await load();
    return result;
  }

  async function unsubscribe(packageId: string) {
    const result = await api.unsubscribePackage({ packageId });
    await load();
    return result;
  }

  return {
    apps,
    loading,
    loaded,
    error,
    load,
    find,
    subscribe,
    unsubscribe,
    ...useNodeActions(load),
    ...useRightsState(load),
    ...useAboutState(),
  };
});
