import { defineStore } from 'pinia';
import { useGlobalStore } from 'src/shared/store';
import { computed, ComputedRef, Ref, ref } from 'vue';
import { Session } from '@wharfkit/session';
import { chainFetch } from 'src/shared/lib/chain';
import { WalletPluginPrivateKey } from '@wharfkit/wallet-plugin-privatekey';
import {
  clearPinCache,
  hasPinCache,
  clearSession,
  configureTokenStorage,
  getWallet,
  isWalletUnlocked,
  exportUnlockedKeyForDocumentSigning,
  lockWallet,
  persistPinCache,
  restoreSession,
  unlockWithPin,
} from '@coopenomics/auth';
import { FailAlert } from 'src/shared/api';
import { PrivateKey } from '@wharfkit/antelope';
import { env } from 'src/shared/config';
import type { IAccount } from 'src/entities/Account/types';
import { useDisplayName } from 'src/shared/lib/composables/useDisplayName';
import { useSystemStore } from 'src/entities/System/model';
import { WalletPluginCoopId } from '../lib/walletPluginCoopId';
import { createCoopIdStorage } from '../lib/coopidStorage';
import { serverLogout } from '../lib/serverLogout';
import { t } from 'src/shared/i18n';

/** Состояние серверной сессии по cookie: гость, действующая, истёкшая, неизвестно. */
type ServerSessionStatus = 'guest' | 'active' | 'expired' | 'unknown' | null;

interface ISessionStore {
  isAuth: Ref<boolean>;
  /** Сессия поднята с сервера по cookie (серверный рендер узнал пайщика). */
  hydratedFromServer: Ref<boolean>;
  /** Сервер ответил, что сессия истекла: локальный вход надо снять. */
  serverSessionExpired: Ref<boolean>;
  serverSessionStatus: Ref<ServerSessionStatus>;
  /** Применить сессию, полученную с сервера: имя пайщика и, если есть, аккаунт. */
  applyServerSession: (input: { username: string; account?: IAccount | null }) => void;
  markServerSessionExpired: () => void;
  setServerSessionStatus: (status: 'guest' | 'unknown') => void;
  username: ComputedRef<string>;
  displayName: ComputedRef<string>;
  init: () => Promise<void>;
  //TODO add Blockchain Session here
  session: Ref<Session | undefined>;
  /**
   * Установить сессию контура CoopID (мост подписи, Эпик 7): построить wharfkit
   * Session с `WalletPluginCoopId` поверх keystore `@coopenomics/auth` (без WIF в
   * globalStore). Вызывается флоу входа CoopID после разблокировки keystore.
   * `persistPin` — записать локальный PIN-кэш (только при свежем входе, не на
   * reload). Возвращает `true`, если сессия установлена.
   */
  establishCoopIdSession: (opts?: { persistPin?: boolean }) => Promise<boolean>;
  /** Сессия построена поверх keystore CoopID (тогда применимо PIN-самообслуживание). */
  isCoopIdSession: ComputedRef<boolean>;
  /** Включён ли кастомный PIN (иначе дефолтный прозрачный `000000`). */
  hasCustomPin: Ref<boolean>;
  /** Открыт ли запрос PIN перед подписью (после авто-лока). */
  pinPrompt: Ref<boolean>;
  /** Активен ли блокирующий PIN-гейт после перезагрузки. */
  pinUnlockPending: Ref<boolean>;
  /** Текст ошибки последнего ввода PIN. */
  pinError: Ref<string>;
  /** Установить или сменить кастомный PIN. */
  setCustomPin: (pin: string) => Promise<void>;
  /** Снять кастомный PIN (вернуть прозрачный дефолт). */
  removeCustomPin: () => Promise<void>;
  /** Подтвердить введённый PIN для подписи. */
  submitSignPin: (pin: string) => void;
  /** Отменить ввод PIN (подпись/разблокировка не состоится). */
  cancelPin: () => void;
  /** Разблокировать keystore по PIN после reload (для PIN-гейта). */
  completePinUnlock: (pin: string) => Promise<boolean>;
  /** Заперт ли keystore CoopID: ключа в памяти нет, подпись потребует PIN. */
  walletLocked: Ref<boolean>;
  /** Запереть keystore немедленно, не дожидаясь простоя. */
  lockWalletNow: () => void;
  /** Отпереть keystore, спросив PIN, если он установлен. `false` — отказались. */
  unlockWalletInteractive: () => Promise<boolean>;
  /** Верен ли PIN-код. Нужно там, где PIN подтверждает право менять сам PIN. */
  verifyPin: (pin: string) => Promise<boolean>;
  close: () => Promise<void>;
  /** Забыть контур CoopID, сохранив ключ и токены незаконченной регистрации. */
  dropCoopIdSession: () => Promise<void>;
  loadComplete: Ref<boolean>;
  // Добавляю данные текущего пользователя
  currentUserAccount: Ref<IAccount | undefined>;
  setCurrentUserAccount: (account: IAccount | undefined) => void;
  /** Ссылка на фотографию пайщика после её замены — снимок читают все столы. */
  setAvatarUrl: (url: string | null) => void;
  clearAccount: () => void;
  // Computed свойства для текущего пользователя
  isRegistrationComplete: ComputedRef<boolean>;
  // status === 'active' — пайщик принят советом, можно показывать дашборд.
  // Промежуточные статусы (created/joined/payed/registered) — публичная главная.
  isFullyActive: ComputedRef<boolean>;
  isChairman: ComputedRef<boolean>;
  isMember: ComputedRef<boolean>;
  // Удобные геттеры для различных типов данных
  userAccount: ComputedRef<IAccount['user_account'] | undefined>;
  privateAccount: ComputedRef<IAccount['private_account'] | undefined>;
  blockchainAccount: ComputedRef<IAccount['blockchain_account'] | undefined>;
  participantAccount: ComputedRef<IAccount['participant_account'] | undefined>;
  providerAccount: ComputedRef<IAccount['provider_account'] | undefined>;
  // Сводка по вступительному платежу — источник истины для восстановления шага
  // регистрации (ожидание/отклонение платежа) после перезагрузки и в любой вкладке.
  registrationPayment: ComputedRef<IAccount['registration_payment'] | undefined>;
}

export const useSessionStore = defineStore('session', (): ISessionStore => {
  const globalStore = useGlobalStore();
  const systemStore = useSystemStore();
  const isAuth = ref(false);
  const loadComplete = ref(false);
  // Личность пришла с серверного рендера (cookie сессии → аккаунт), а не из
  // восстановления ключей в браузере. Флаг живёт до первого `init()` на клиенте:
  // ключи и токены есть только в браузере, их надо поднять как обычно.
  const hydratedFromServer = ref(false);
  // Сервер увидел cookie сессии, но сессия завершена или истекла: страница
  // рендерится как «войдите», а не как гостевая.
  const serverSessionExpired = ref(false);
  // Что серверный рендер знал о пайщике: гидратируется на клиент, чтобы тот
  // понял, узнал ли его сервер (и нужно ли поставить cookie сессии).
  const serverSessionStatus = ref<ServerSessionStatus>(null);

  /**
   * След событий сессии в хранилище браузера — для разбора выбросов на вход.
   * Пайщика иногда уводит на вход при живой сессии (dev-стенд, перезагрузка во
   * время обновления, раз из десятков): из хранилища пропадает локальный кэш
   * ключа, а что его стёрло, по журналам не видно — запись из консоли не
   * успевает уйти до перезагрузки страницы. След переживает перезагрузку:
   * кто закрыл сессию, из какого места, что ответил серверный рендер.
   * Поведение входа он не меняет, секретов не содержит. Читать: в консоли
   * браузера `JSON.parse(localStorage.getItem('coop:session-trace'))`.
   */
  const SESSION_TRACE_KEY = 'coop:session-trace';
  const SESSION_TRACE_LIMIT = 12;
  const traceSession = (event: string, details: Record<string, unknown> = {}): void => {
    if (typeof window === 'undefined') return;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(SESSION_TRACE_KEY) || '[]');
      const entry = {
        at: new Date().toISOString(),
        event,
        url: window.location.pathname,
        server: serverSessionStatus.value,
        stack: (new Error().stack ?? '').split('\n').slice(2, 8).map((line) => line.trim()),
        ...details,
      };
      localStorage.setItem(SESSION_TRACE_KEY, JSON.stringify([...(Array.isArray(saved) ? saved : []), entry].slice(-SESSION_TRACE_LIMIT)));
    } catch {
      // След — подсказка для разбора: сбой записи вход не затрагивает.
    }
  };
  const currentUserAccount = ref<IAccount | undefined>();

  const session = ref();

  // Аккаунт контура CoopID (когда сессия построена поверх keystore @coopenomics/auth,
  // а не легаси globalStore.wif). Источник fallback'а для username/isAuth.
  const coopIdAccount = ref('');

  // PIN-кэш ключа (уточнённая модель Эпика 7): пароль/ключ — реальная at-rest
  // защита; PIN — необязательный барьер «от постороннего» поверх уже
  // разблокированного устройства. Дефолт `000000` прозрачен (авто-unlock без
  // спроса); кастомный PIN спрашивается при подписи после авто-лока (30 мин) и на
  // reload. Маркер «кастомный PIN включён» лежит рядом с кэшем (cache-запись есть
  // всегда после входа, поэтому отдельный флаг кастомности).
  const PIN_MARKER_KEY = 'coopid.wallet.pin-custom';
  const hasCustomPin = ref(false);
  const isCoopIdSession = computed(() => !!coopIdAccount.value);
  // Запрос PIN у пользователя. 'sign' — перед подписью после авто-лока
  // (промис-ориентированный, приложение уже смонтировано); pinUnlockPending —
  // блокирующий гейт на reload (до загрузки кабинета). pinError — текст ошибки.
  const pinPrompt = ref(false);
  const pinUnlockPending = ref(false);
  const pinError = ref('');
  // Заперт ли keystore — то же, что `isWalletUnlocked()`, но в виде состояния, за
  // которым может следить интерфейс. Функция пакета отвечает на вопрос в момент
  // вызова и о том, что ключ стёрся по простою, никого не уведомляет.
  const walletLocked = ref(true);
  let pinResolver: ((pin: string | null) => void) | null = null;

  const loadPinMarker = async (): Promise<void> => {
    hasCustomPin.value = (await coopStorage().get(PIN_MARKER_KEY).catch(() => null)) === '1';
  };

  /** Запросить у пользователя PIN перед подписью (промис ждёт submit/cancel из PinPrompt). */
  const requestPin = (): Promise<string | null> => {
    pinError.value = '';
    pinPrompt.value = true;
    return new Promise((resolve) => {
      pinResolver = resolve;
    });
  };

  /** Пользователь ввёл PIN в диалоге подписи. */
  const submitSignPin = (pin: string): void => {
    pinPrompt.value = false;
    pinResolver?.(pin);
    pinResolver = null;
  };

  /** Пользователь отменил ввод PIN (подпись не состоится). */
  const cancelPin = (): void => {
    pinPrompt.value = false;
    pinResolver?.(null);
    pinResolver = null;
  };

  // Авто-лок keystore по простою (уточнённая at-rest модель): RAM-ключ стирается
  // через AUTO_LOCK_MS, следующая подпись поднимет его из PIN-кэша (прозрачно при
  // дефолтном ПИН). Таймер скользящий — продлевается на каждой подписи (см.
  // ensureWalletUnlocked). Только для CoopID-контура; легаси globalStore не трогаем.
  const AUTO_LOCK_MS = 30 * 60 * 1000;
  let autoLockTimer: ReturnType<typeof setTimeout> | null = null;

  const coopStorage = () => createCoopIdStorage(systemStore.info.coopname);

  const armAutoLock = () => {
    if (!coopIdAccount.value) return;
    if (autoLockTimer) clearTimeout(autoLockTimer);
    // timing: timeout — автоблокировка ключа после простоя
    autoLockTimer = setTimeout(() => {
      lockWalletNow();
    }, AUTO_LOCK_MS);
  };

  /**
   * Запереть keystore сразу: ключ уходит из памяти целиком — и из хранилища
   * контура, и из общего стора, куда он выдан для подписи документов.
   *
   * Тем же путём срабатывает и простой, поэтому «заперлось само» и «заперли
   * руками» неотличимы: одно состояние и один способ вернуться — ввести PIN.
   */
  const lockWalletNow = (): void => {
    if (autoLockTimer) {
      clearTimeout(autoLockTimer);
      autoLockTimer = null;
    }
    lockWallet();
    globalStore.clearSessionKey();
    walletLocked.value = true;
  };

  /**
   * Отпереть keystore по требованию пайщика — тем же путём, что и подпись: при
   * установленном PIN спросит его, при дефолтном отопрёт молча. Отказ от ввода
   * возвращает `false`, а не бросает: это не сбой, а передумали.
   */
  const unlockWalletInteractive = async (): Promise<boolean> => {
    try {
      await ensureWalletUnlocked();
      return true;
    }
    catch {
      return false;
    }
  };

  /**
   * Выдаёт ключ разблокированной сессии в общий стор — оттуда его берёт подпись
   * документов кооператива (повестка совета, заявления, акты). В памяти, без записи
   * в браузерное хранилище.
   *
   * Нужно потому, что подпись документов собирается классом SDK, принимающим ключ
   * строкой, тогда как подпись транзакций уже ходит через мост и ключа не видит.
   * Пока класс не научится подписывать чужими руками, вход по паролю без этой выдачи
   * оставляет пайщика без единой доступной подписи.
   */
  const publishSessionKey = async (): Promise<void> => {
    if (!isWalletUnlocked()) return;
    const wallet = await getWallet();
    globalStore.useSessionKey(wallet.account, exportUnlockedKeyForDocumentSigning());
  };

  /**
   * Гарантирует разблокированный keystore перед подписью CoopID (единственная
   * точка перехвата для всех session.transact — вызывается из WalletPluginCoopId).
   * Если заперт (после авто-лока/reload) — поднимает ключ из локального PIN-кэша.
   * Дефолтный ПИН делает это прозрачно; кастомный ПИН бросит VaultDecryptionFailed
   * (запрос ПИН — отдельная история на столе пайщика). Продлевает авто-лок.
   */
  const ensureWalletUnlocked = async (): Promise<void> => {
    if (!isWalletUnlocked()) {
      const storage = coopStorage();
      if (hasCustomPin.value) {
        // Кастомный PIN: спрашиваем у пользователя (повторяем до верного или отмены).
        let wallet: Awaited<ReturnType<typeof unlockWithPin>> | null = null;
        while (!wallet) {
          const pin = await requestPin();
          if (pin === null)
            throw new Error(t('session.error.pinRequired'));
          wallet = await unlockWithPin({ pin, storage }).catch(() => null);
          if (!wallet) pinError.value = t('session.store.invalidPinError');
        }
        pinError.value = '';
      } else {
        // Дефолтный PIN — прозрачная разблокировка без спроса.
        const wallet = await unlockWithPin({ storage });
        if (!wallet)
          throw new Error(t('session.error.keystoreLocked'));
      }
    }
    // После любой разблокировки ключ снова доступен подписи документов.
    await publishSessionKey();
    walletLocked.value = false;
    armAutoLock();
  };

  // Подпись документов берёт ключ из общего стора и о запертом кошельке не знает.
  // Отдаём туда отпирание: заперто — спросит PIN, а не уронит подпись.
  globalStore.setUnlockProvider(() => ensureWalletUnlocked());

  /**
   * Верен ли PIN-код.
   *
   * Проверка и есть разблокировка: локальный кэш ключа зашифрован самим PIN-ом,
   * и единственный способ убедиться в верности — попробовать им расшифровать.
   * Отдельного «пароля от PIN-кода» в этой модели нет и быть не может.
   */
  const verifyPin = async (pin: string): Promise<boolean> => {
    const wallet = await unlockWithPin({ pin, storage: coopStorage() }).catch(() => null);
    if (!wallet) return false;
    await publishSessionKey();
    walletLocked.value = false;
    armAutoLock();
    return true;
  };

  /** Установить/сменить кастомный PIN: перешифровать RAM-ключ под новым PIN + маркер. */
  const setCustomPin = async (pin: string): Promise<void> => {
    await ensureWalletUnlocked();
    const storage = coopStorage();
    await persistPinCache({ pin, storage });
    await storage.set(PIN_MARKER_KEY, '1');
    hasCustomPin.value = true;
  };

  /** Снять кастомный PIN: вернуть прозрачный дефолтный PIN + убрать маркер. */
  const removeCustomPin = async (): Promise<void> => {
    await ensureWalletUnlocked();
    const storage = coopStorage();
    await persistPinCache({ storage });
    await storage.remove(PIN_MARKER_KEY).catch(() => undefined);
    hasCustomPin.value = false;
  };

  /**
   * Завершить reload-гейт: разблокировать keystore введённым PIN. На успехе
   * снимает pinUnlockPending; загрузку кабинета доводит вызывающий
   * (PinPrompt → useInitWalletProcess().run), чтобы не плодить циклический импорт.
   */
  const completePinUnlock = async (pin: string): Promise<boolean> => {
    const wallet = await unlockWithPin({ pin, storage: coopStorage() }).catch(() => null);
    if (!wallet) {
      pinError.value = t('session.store.invalidPinError');
      return false;
    }
    pinError.value = '';
    pinUnlockPending.value = false;
    await publishSessionKey();
    return true;
  };

  const establishCoopIdSession = async (opts?: {
    persistPin?: boolean;
  }): Promise<boolean> => {
    const storage = coopStorage();
    // На reload keystore заперт — поднимаем из PIN-кэша (дефолт прозрачно). Если
    // кэша нет (на этом устройстве не входили) — CoopID-сессии нет, выходим.
    if (!isWalletUnlocked()) {
      const restored = await unlockWithPin({ storage }).catch(() => null);
      if (!restored) return false;
    }
    // PIN-кэш пишем ТОЛЬКО при свежем входе: на reload перешифровка дефолтным ПИН
    // затёрла бы кастомный ПИН пользователя.
    //
    // Дожидаемся завершения записи до окончания входа: с hash-wasm деривация
    // занимает доли секунды, а fire-and-forget оставлял пустой кэш при быстрой
    // перезагрузке или HMR, после чего `session.init()` сбрасывал сессию в гостя.
    if (opts?.persistPin) {
      try {
        await persistPinCache({ storage });
      } catch (e) {
        traceSession('persist-pin-error', {
          message: e instanceof Error ? e.message : String(e),
        });
        console.warn('[session] не удалось сохранить локальный кэш ключа:', e);
      }
    }

    const wallet = await getWallet();
    session.value = new Session(
      {
        actor: wallet.account,
        permission: 'active',
        chain: {
          id: env.CHAIN_ID as string,
          url: env.CHAIN_URL as string,
        },
        walletPlugin: new WalletPluginCoopId({
          publicKey: wallet.publicKey,
          ensureUnlocked: ensureWalletUnlocked,
        }),
      },
      // Отказ узла разбирается перехватчиком: дальше по стеку от ответа цепи
      // остаётся одна строка без кода и тела.
      { fetch: chainFetch },
    );
    coopIdAccount.value = wallet.account;
    isAuth.value = true;
    // Документы кооператива подписываются ключом из общего стора — выдаём его туда,
    // иначе вход по паролю не даёт подписать ничего.
    await publishSessionKey();
    walletLocked.value = false;
    armAutoLock();
    return true;
  };

  const setCurrentUserAccount = (account: IAccount | undefined) => {
    currentUserAccount.value = account;
  };

  /**
   * Смена фотографии правит запись аккаунта в сторе: столы читают снимок
   * оттуда, и без этого новая фотография держалась до ухода со страницы, а
   * потом снова уступала место инициалам.
   */
  const setAvatarUrl = (url: string | null): void => {
    if (!currentUserAccount.value) return;
    currentUserAccount.value = { ...currentUserAccount.value, avatar_url: url };
  };

  const clearAccount = () => {
    setCurrentUserAccount(undefined);
  };

  /**
   * Забыть контур CoopID — токены, PIN-кэш, маркер и ключ в памяти, — не трогая
   * легаси-записи в IndexedDB.
   *
   * Легаси-записи — это ключ и токены незаконченной регистрации (`createUser`).
   * Они принадлежат другому человеку, чем сессия CoopID, когда в браузере осталась
   * сессия пайщика прежней базы узла: стирать их вместе с ней значит потерять ключ
   * нового пайщика, и продолжить вступление станет нечем.
   */
  const dropCoopIdSession = async (): Promise<void> => {
    traceSession('drop-coopid', { account: coopIdAccount.value });
    const hadCoopId = Boolean(coopIdAccount.value);
    if (hadCoopId) {
      isAuth.value = false;
      session.value = undefined;
      currentUserAccount.value = undefined;
    }
    if (autoLockTimer) clearTimeout(autoLockTimer);
    lockWallet();
    const storage = coopStorage();
    await clearPinCache(storage).catch(() => undefined);
    await storage.remove(PIN_MARKER_KEY).catch(() => undefined);
    await clearSession();
    coopIdAccount.value = '';
    walletLocked.value = true;
    hasCustomPin.value = false;
    pinUnlockPending.value = false;
    pinPrompt.value = false;
    pinError.value = '';
  };

  const close = async (): Promise<void> => {
    traceSession('close', { wasAuth: isAuth.value });
    isAuth.value = false;
    session.value = undefined;
    currentUserAccount.value = undefined;

    // «Забыть устройство» целиком: ключ из памяти, PIN-кэш, маркер и токены.
    //
    // Чистим безусловно, а не только при построенной сессии. На PIN-гейте после
    // перезагрузки сессии ещё нет — есть только токены и запертый keystore, — и
    // при прежнем условии «Войти заново» не стирал ничего: следующая загрузка
    // упиралась в тот же гейт, а под ним лежала форма входа, до которой было не
    // добраться. Выйти из кабинета становилось нельзя вовсе.
    //
    // Токены затираем тоже: с ними одними гейт поднимется снова, даже без ключа.
    await dropCoopIdSession();
    await globalStore.logout();
  };

  /** Серверный рендер опознал пайщика по cookie: кладём личность и аккаунт в стор до рендера. */
  const applyServerSession = (input: { username: string; account?: IAccount | null }): void => {
    isAuth.value = true;
    coopIdAccount.value = input.username;
    if (input.account) currentUserAccount.value = input.account;
    loadComplete.value = true;
    hydratedFromServer.value = true;
    serverSessionStatus.value = 'active';
  };

  const markServerSessionExpired = (): void => {
    serverSessionExpired.value = true;
    serverSessionStatus.value = 'expired';
  };

  const setServerSessionStatus = (status: 'guest' | 'unknown'): void => {
    serverSessionStatus.value = status;
  };

  /**
   * Сервер узнал пайщика по cookie, а в браузере его ключей нет: войти этой
   * сессией нельзя. Оставленный аккаунт сервера чужой для того, кто дальше работает
   * в браузере, — 16.10.2026 так в регистрацию нового пайщика подмешивался
   * принятый, и на секунду появлялось меню кабинета. Забываем и аккаунт, и cookie,
   * чтобы следующий заход не подставил его снова.
   */
  const forgetOrphanedServerSession = (): void => {
    traceSession('server-session-orphaned');
    currentUserAccount.value = undefined;
    void serverLogout();
  };

  const init = async () => {
    // На клиенте после гидрации личность известна, но ключей и токенов в памяти
    // нет — они живут только в браузере. Снимаем серверную отметку и
    // восстанавливаем сессию обычным путём; аккаунт при этом остаётся.
    const hydrated = hydratedFromServer.value && typeof window !== 'undefined';
    if (hydrated) {
      hydratedFromServer.value = false;
      isAuth.value = false;
      coopIdAccount.value = '';
    }
    // Сервер видел cookie сессии, но сессия завершена или отозвана. Остатки
    // ключей и токенов в браузере уже никого не откроют — забываем устройство,
    // иначе кабинет считал бы себя вошедшим и получал отказ на каждом запросе.
    if (serverSessionExpired.value && typeof window !== 'undefined') {
      traceSession('server-session-expired');
      serverSessionExpired.value = false;
      await close();
      return;
    }
    // Сессия CoopID уже установлена — восстанавливать нечего, и трогать её нельзя.
    // Ниже идёт восстановление с нуля, и легаси-ветка в нём присваивает `isAuth`
    // результат проверки легаси-ключа, которого у входа по паролю нет — живая
    // сессия на мгновение становилась неавторизованной. Кабинет на это мгновение
    // разбирался и собирался заново: весь набор запросов кабинета уходил на
    // сервер дважды подряд, вход растягивался на лишние секунды.
    if (isAuth.value && coopIdAccount.value) return;

    if (!globalStore.hasCreditials) {
      // Сначала контур CoopID, легаси — только если контура на устройстве нет.
      //
      // Порядок обратный прежнему, и это принципиально. Легаси-записи в IndexedDB
      // (ключ/токены под пустым паролем) переживают миграцию на пароль: их пишет
      // регистрация, а стирал прежде только переход «ключ → пароль» из кабинета.
      // Пока легаси проверялся первым, мигрировавший пайщик после F5 получал
      // сессию на РОТИРОВАННОМ ключе и отозванных токенах — до живого vault'а
      // дело не доходило вовсе. Кто на устройстве не входил по паролю, токенов
      // CoopID здесь не найдёт, и легаси-ветка ниже отработает как раньше.
      //
      // Токены — из персистентного хранилища (паритет с легаси: переживание F5),
      // ключ — из локального PIN-кэша (мост подписи, Эпик 7).
      try {
        configureTokenStorage(coopStorage());
        const hasTokens = await restoreSession();
        await loadPinMarker();
        if (hasTokens && hasCustomPin.value && !isWalletUnlocked()) {
          // Кастомный PIN: keystore заперт после reload — поднимаем блокирующий
          // PIN-гейт. PinPrompt разблокирует ключ и до-инициализирует кабинет.
          pinUnlockPending.value = true;
          return;
        }
        if (await establishCoopIdSession()) return;
        // Токены сессии в браузере есть, а поднять её не вышло: пайщик уйдёт на вход при живой сессии.
        if (hasTokens) traceSession('restore-failed', { pinCache: await hasPinCache(coopStorage()).catch(() => null) });
      } catch (e: any) {
        traceSession('restore-error', { message: e instanceof Error ? e.message : String(e) });
        console.error(e);
      }

      // Легаси-контур: вход по ключу доступа. Живой сценарий здесь один —
      // незаконченная регистрация: `createUser` кладёт ключ и токены в IndexedDB,
      // и остаток регистрации (заявление, оплата, ожидание совета) держится на них.
      await globalStore.init();
      isAuth.value = globalStore.hasCreditials;

      if (hydrated && !isAuth.value) forgetOrphanedServerSession();

      try {
        if (globalStore.hasCreditials) {
          session.value = new Session(
            {
              actor: globalStore.username,
              permission: 'active',
              chain: {
                id: env.CHAIN_ID as string,
                url: env.CHAIN_URL as string,
              },
              walletPlugin: new WalletPluginPrivateKey(
                globalStore.wif as PrivateKey,
              ),
            },
            { fetch: chainFetch },
          );
        }
      } catch (e: any) {
        console.error(e);
        FailAlert(e);
        close();
        globalStore.logout();
      }
    }
  };

  // Компьютед для проверки завершения регистрации пользователя
  const isRegistrationComplete = computed(() =>
    Boolean(
      currentUserAccount.value && currentUserAccount.value.participant_account,
    ),
  );

  // Пайщик принят советом (status === 'active' из users в моно).
  // Используется как порог для dashboard/wallet/документов. На промежуточных
  // статусах (created/joined/payed/registered) показываем публичную главную —
  // не редиректим, не дёргаем кошелёк, не открываем подписи оферт.
  const isFullyActive = computed(
    () => currentUserAccount.value?.user_account?.status === 'active',
  );

  const isChairman = computed(() => {
    const chairman = currentUserAccount.value?.provider_account?.role === 'chairman';
    return chairman;
  });

  const isMember = computed(() => {
    const member = currentUserAccount.value?.provider_account?.role === 'member';
    return member;
  });

  // Удобные геттеры для различных типов данных
  const userAccount = computed(() => currentUserAccount.value?.user_account);
  const privateAccount = computed(() => currentUserAccount.value?.private_account);
  const blockchainAccount = computed(
    () => currentUserAccount.value?.blockchain_account,
  );
  const participantAccount = computed(
    () => currentUserAccount.value?.participant_account,
  );
  const providerAccount = computed(
    () => currentUserAccount.value?.provider_account,
  );
  const registrationPayment = computed(
    () => currentUserAccount.value?.registration_payment,
  );

  // username легаси-контура; для CoopID-сессии globalStore пуст — fallback на аккаунт keystore.
  const username = computed(() => globalStore.username || coopIdAccount.value);

  // Display name пользователя (ФИО или название организации)
  const displayName = computed(() => {
    const userProfile = privateAccount.value?.individual_data ||
                       privateAccount.value?.organization_data ||
                       privateAccount.value?.entrepreneur_data ||
                       null;

    const { displayName: computedDisplayName } = useDisplayName(userProfile);
    return computedDisplayName.value;
  });

  return {
    isAuth,
    hydratedFromServer,
    serverSessionExpired,
    serverSessionStatus,
    applyServerSession,
    markServerSessionExpired,
    setServerSessionStatus,
    init,
    session,
    establishCoopIdSession,
    isCoopIdSession,
    hasCustomPin,
    pinPrompt,
    pinUnlockPending,
    pinError,
    setCustomPin,
    removeCustomPin,
    submitSignPin,
    cancelPin,
    completePinUnlock,
    walletLocked,
    lockWalletNow,
    unlockWalletInteractive,
    verifyPin,
    username,
    displayName,
    close,
    dropCoopIdSession,
    loadComplete,
    currentUserAccount,
    setCurrentUserAccount,
    setAvatarUrl,
    clearAccount,
    isRegistrationComplete,
    isFullyActive,
    isChairman,
    isMember,
    // Удобные геттеры для различных типов данных
    userAccount,
    privateAccount,
    blockchainAccount,
    participantAccount,
    providerAccount,
    registrationPayment,
  };
});
