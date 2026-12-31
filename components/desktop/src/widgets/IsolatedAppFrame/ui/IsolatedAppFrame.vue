<template lang="pug">
//- Изолированная рамка приложения каталога (487-18). Код приложения стол не
//- выполняет: он живёт в рамке с отдельным происхождением (sandbox без
//- allow-same-origin) и общается со столом командами моста. Фронт — сборка по
//- адресу версии (src, 487-39) либо одна страница строкой (srcdoc). Рамка
//- вкладки участка и окна поверх стола стоит вне макета страницы — корнем
//- у неё обычный блок (487-46).
component.isolated-frame(:is='rootTag', :class="{ 'isolated-frame--pooled': pooled, 'isolated-frame--full': fullFrame }")
  //- Страница приложения грузится (первый запуск рамки, embed либо команда
  //- моста `loading`): полоса вдоль верхнего края области приложения, под шапкой стола.
  PageLoadingBar(:visible='frameBusy', contained)
  //- Рамка приложения живёт и под клиентом службы: команды моста идут дальше.
  iframe.isolated-frame__view(
    ref='frameEl',
    :class="{ 'isolated-frame__view--pending': !painted || embedSrc }",
    :sandbox='FRAME_SANDBOX',
    referrerpolicy='no-referrer',
    :src='frameSrc || undefined',
    :srcdoc='frameSrc ? undefined : framedHtml',
    :title="$t('isolatedApp.frameTitle', { app: title })",
    @load='reveal.loaded()'
  )

  //- Клиент внешней службы (Matrix) на месте страницы приложения — команда
  //- моста `embed` (решение владельца 02.12.2026). Адрес клиента назвало ядро,
  //- рамка выбрала только службу и маршрут внутри клиента. Клиент работает на
  //- своём происхождении: хранилище, камера и микрофон — как в прежнем столе.
  iframe.isolated-frame__view.isolated-frame__embed(
    v-if='embedSrc',
    :class="{ 'isolated-frame__view--pending': !embedLoaded }",
    :src='embedSrc',
    allow='camera; microphone; display-capture; clipboard-write; fullscreen',
    referrerpolicy='no-referrer',
    :title="$t('isolatedApp.frameTitle', { app: title })",
    @load='onEmbedLoaded'
  )

  //- Заглушка недоступности бэкенда конкретного приложения: закрывает только
  //- область рамки, оставляя рабочими шапку, меню и переключение столов.
  .isolated-frame__unavailable(v-if='appUnavailable')
    .isolated-frame__unavailable-card
      .isolated-frame__unavailable-icon
        q-icon(name='engineering', size='28px')
      .isolated-frame__unavailable-title {{ $t('isolatedApp.unavailableTitle', { app: title }) }}
      .isolated-frame__unavailable-body
        | {{ $t('isolatedApp.unavailableBody') }}
      BaseButton(
        variant='secondary',
        size='sm',
        :loading='appRetrying',
        @click='retryAppHealth'
      ) {{ $t('isolatedApp.unavailableRetry') }}

  //- Окно подписи рисует стол: текст документа получен от ядра, показан в
  //- рамке без сценариев, ключ пайщика приложению не передаётся.
  //- Зоны окна (слово владельца 08.12.2026): заголовок со значком пера «Подпишите документ»,
  //- лист документа и одна кнопка «Подписать документ». Подписанта, дату,
  //- приложение и пояснение о ключе окно не показывает: стороны и дата — в
  //- тексте документа. Закрыть без подписи — крестик в шапке.
  BaseDialog(v-model='signDialog', size='xl', canvas)
    template(#head)
      .sign-head
        .sign-head__mark
          q-icon(name='draw', size='20px')
        span.sign-head__title {{ $t('isolatedApp.sign.title') }}
    .sign-sheet
      iframe.sign-sheet__page(
        v-if='pendingDocument',
        sandbox='',
        referrerpolicy='no-referrer',
        :srcdoc='signDocHtml',
        :title='signDocTitle'
      )
    BaseBanner.q-mt-md(v-if='signError', variant='neg') {{ signError }}
    template(#footer)
      BaseButton(variant='primary', :loading='signing', @click='confirmSign') {{ $t('isolatedApp.sign.confirm') }}

  //- Окно камеры по команде моста `scan` (04.12.2026): изолированной рамке
  //- браузер камеру не даёт, камеру открывает стол, рамка получает код.
  FrameScanDialog(
    v-model='scanOpen',
    :app='title',
    :formats='scanFormats',
    :hint='scanHint',
    @scanned='onScanned'
  )

  //- Паспорт пайщика по команде моста `requirePassport`: диалог стола,
  //- паспорт рамке не передаётся (решение владельца 03.12.2026).
  CollectPassportDialog(v-model='passportDialogOpen', @saved='onPassportSaved')

  //- Реквизиты пайщика по команде моста `managePaymentMethods`: единое окно
  //- стола для всех приложений каталога (решение владельца 21.12.2026).
  ManagePaymentMethodsDialog(v-model='paymentMethodsDialogOpen', :username='session.username')

  //- Окно операции с аккаунта пайщика — команда моста `transact` (решение
  //- владельца 02.12.2026). Строки «с чем вы соглашаетесь» составило ядро по
  //- проверенным действиям; рамка их не задаёт.
  BaseDialog(v-model='transactOpen', :title="$t('isolatedApp.transact.title')", size='md')
    p.t-sm.q-mb-sm {{ $t('isolatedApp.transact.intro', { app: title }) }}
    ul.isolated-frame__consent
      li.q-mb-xs(v-for='(line, index) in transactLines', :key='index') {{ line }}
    p.t-sm.t-muted.q-mt-sm {{ $t('isolatedApp.transact.note') }}
    BaseBanner.q-mt-sm(v-if='transactError', variant='neg') {{ transactError }}
    template(#footer)
      BaseButton(variant='ghost', :disabled='transactBusy', @click='transactOpen = false') {{ $t('common.action.cancel') }}
      BaseButton(variant='primary', :loading='transactBusy', @click='transact.confirm()') {{ $t('isolatedApp.transact.confirm') }}
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useAppFrames } from 'src/entities/AppVersion';
import { useRoute, useRouter } from 'vue-router';
import axios from 'axios';
import { QPage, copyToClipboard } from 'quasar';
import {
  BaseBanner,
  BaseButton,
  BaseDialog,
  DECLINED_BY_MEMBER,
  PAGE_LOADING_DELAY_MS,
  PageLoadingBar,
} from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api/alerts';
import { env } from 'src/shared/config';
import { frameCameraAllowed, frameCapabilitiesOf, frameMapsInit } from '../model/frame-capabilities';
import { silentSignAllowed } from '../model/silent-sign';
import { createFrameReveal } from '../model/frame-reveal';
import { resolveAccessToken } from 'src/shared/api/access-token';
import { signDocument, type ZGeneratedDocument } from 'src/shared/lib/document/model/entity';
import { CollectPassportDialog, useRequirePassport } from 'src/features/User/CollectPassport';
import ManagePaymentMethodsDialog from './ManagePaymentMethodsDialog.vue';
import { useSessionStore } from 'src/entities/Session';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { prepareDocumentArchive } from 'src/shared/lib/document';
import { saveBlob } from 'src/shared/lib/utils';
import type { IDocumentAggregate } from 'src/entities/Document/model/types';
import { useSystemStore } from 'src/entities/System/model';
import { t } from 'src/shared/i18n';
import { useHeaderActions } from 'src/shared/hooks';
import { registerLiveReload } from 'src/shared/lib/realtime';
import { registerMenuSubItems, unregisterMenuSubItems } from 'src/shared/hooks/useMenuSubItems';
import type { RailItem } from 'src/shared/ui/layout/AppDrawer';
import type { FramePage } from '../model/descriptor';
import { isAllowedCoreRequest } from '../model/core-operations';
import { appSessionToken } from '../model/app-session';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { rememberReturnAfterAuth } from 'src/shared/lib/navigation';
import type { ISignedDocument2 } from 'src/entities/Document/model';
import BridgeActionButton from './BridgeActionButton.vue';
import FrameScanDialog from './FrameScanDialog.vue';
import { useFrameTransact } from '../model/transact';
import { nextFrameInstance } from '../model/instance';
import {
  BRIDGE_MARK,
  BridgeEvent,
  FRAME_SANDBOX,
  SCAN_DEFAULT_FORMATS,
  BridgeNotifyKind,
  actionPressEvent,
  bridgeEvent,
  embedSource,
  liveTableRef,
  navigateTarget,
  ROUTE_QUERY_KEYS_MAX,
  ROUTE_QUERY_VALUE_MAX,
  packageCoords,
  parseBridgeRequest,
  withFramePolicy,
  type BridgeAction,
  type BridgeMenuSubItem,
  type BridgeRequest,
} from '../model/bridge';
import {
  frameBackdrop,
  frameBackdropClicks,
  frameLayout,
  frameViewport,
  hiddenFrameRefuses,
  isFrameFull,
  setFrameBackdrop,
  setFrameFull,
} from '../model/frame-pool';

const props = defineProps<{
  /** Пакет каталога, `@scope/name`. */
  packageId: string;
  /** Название приложения для заголовков. */
  title: string;
  /** Страница приложения — HTML из проверенного по хэшу пакета (одностраничный фронт). */
  html: string;
  /** Адрес входного файла сборки фронта по версии; задан — `html` не используется. */
  src?: string | null;
  /** Рабочий стол приложения: из его имени стол строит имена маршрутов страниц. */
  workspace?: string;
  /**
   * Страницы приложения в меню стола — всех его рабочих столов (487-46);
   * пусто — приложение одностраничное.
   */
  pages?: FramePage[];
  /** Операции ядра из описателя пакета: их рамка выполняет командой `core` (487-46). */
  coreOperations?: string[];
  /** Таблицы цепи из описателя пакета: их рамка слушает командой `watch` (487-46). */
  chainTables?: string[];
  /**
   * Страница приложения вне маршрута стола (487-46): вкладка участка и окно
   * поверх стола показывают одну страницу с параметрами, адрес стола при
   * этом другой. Не задана — страницу называет маршрут стола.
   */
  fixedPage?: { page: string; params: Record<string, string> } | null;
  /**
   * Окно живёт в наборе окон макета (487-46): одно на приложение, между
   * переходами не пересоздаётся. Корень — блок, а не страница макета.
   */
  pooled?: boolean;
  /**
   * Окно набора скрыто: пайщик в другом столе. Приложение работает, но
   * подпись, операция с аккаунта и камера получают отказ, кнопки и
   * заголовок шапки сняты до показа.
   */
  hidden?: boolean;
  /**
   * Место страницы приложения на экране — положение метки набора окон
   * (09.12.2026). Рамка во весь экран сообщает его приложению событием
   * `layout`, приложение держит страницу на этом месте.
   */
  layoutBox?: { top: number; left: number; width: number; height: number } | null;
}>();

/** Рамка окна поверх стола сообщает, что дело сделано (команда `close`). */
const emit = defineEmits<{ close: [] }>();

/** Рамка во весь экран: окно набора, приложение держит страницу на месте само. */
const fullFrame = computed(() => Boolean(props.pooled) && isFrameFull(props.packageId));

/** Место страницы для приложения; `null` — метки нет (окно скрыто). */
function currentLayout() {
  return props.layoutBox ? frameLayout(props.layoutBox, frameViewport()) : null;
}

/** Страница стола — `q-page` макета; рамка вне маршрута стоит вне макета. */
const rootTag = computed(() => (props.fixedPage || props.pooled ? 'div' : QPage));

/** Токены оформления стола, которые рамка получает для своей вёрстки. */
const THEME_TOKENS = [
  '--p-canvas', '--p-surface', '--p-surface-2', '--p-ink', '--p-ink-2', '--p-ink-3',
  '--p-line', '--p-primary', '--p-primary-soft', '--p-pos', '--p-neg', '--p-warn',
] as const;

const session = useSessionStore();
const system = useSystemStore();
const desktop = useDesktopStore();

const frameEl = ref<HTMLIFrameElement | null>(null);
/** Страница приложения отрисована в теме стола — каркас загрузки снимается. */
const painted = ref(false);
const reveal = createFrameReveal(() => {
  painted.value = true;
});

// ── Токен приложения ─────────────────────────────────────────────────────
/** Токен пайщика для бэкенда этого приложения; в рамку он не передаётся. */
function ensureAppToken(): Promise<string> {
  return appSessionToken(props.packageId);
}

// ── Команды моста ────────────────────────────────────────────────────────
function themeForFrame(): { mode: string; tokens: Record<string, string> } {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const tokens: Record<string, string> = {};
  for (const name of THEME_TOKENS) tokens[name] = style.getPropertyValue(name).trim();
  return { mode: root.getAttribute('data-theme') ?? 'light', tokens };
}

/**
 * Страница приложения с политикой рамки (сети у неё нет, только мост) и
 * токенами оформления стола: первый кадр страницы уже в теме стола.
 */
/**
 * Что рисует рамка: версия из хранилища рамок, иначе из маршрута (02.12.2026).
 * Оркестратор поставил новую версию — хранилище подменяет адрес, браузер
 * перезагружает только рамку; у открытой рамки — после «Обновить» в тосте.
 */
const frames = useAppFrames();
const frameSource = computed(() => frames.current[props.packageId]);
const frameSrc = computed(() => (frameSource.value ? frameSource.value.src : props.src ?? null));
const frameHtml = computed(() => frameSource.value?.html || props.html);
// Перечни версии, которую рисует рамка: из хранилища рамок вместе с адресом.
const allowedCoreOperations = computed(() => frameSource.value?.coreOperations ?? props.coreOperations ?? []);
const allowedChainTables = computed(() => frameSource.value?.chainTables ?? props.chainTables ?? []);
// Новая версия грузится заново — каркас загрузки до её отрисовки.
watch([frameSrc, frameHtml], () => {
  painted.value = false;
  reveal.reset();
});
const framedHtml = computed(() => withFramePolicy(frameHtml.value, themeForFrame().tokens));

const SUBGRAPH_UNAVAILABLE_CODES = new Set([
  'SUBGRAPH_UNAVAILABLE',
  'FETCH_ERROR',
  'DOWNSTREAM_SERVICE_ERROR',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
]);
const SUBGRAPH_UNAVAILABLE_RE =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|fetch failed|502 Bad Gateway|503 Service Unavailable|504 Gateway/i;
// Когда бэкенд приложения падает, DynamicSupergraphManager исключает его подграф
// из суперграфа, и шлюз начинает отвечать HTTP 400 GRAPHQL_VALIDATION_FAILED:
// Cannot query field "..." on type "Query|Mutation|Subscription".
const SUBGRAPH_EXCLUDED_FIELD_RE =
  /Cannot query field ["'][^"']+["'] on type ["'](?:Query|Mutation|Subscription)["']/i;

const appUnavailable = ref(false);
const appRetrying = ref(false);
let lastProbeQuery: { query: unknown; variables: unknown } | null = null;
let probeTimer: ReturnType<typeof setInterval> | null = null;
let lastWatchedTables: string[] = [];

function isSubgraphUnavailableData(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const errors = (payload as { errors?: unknown }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return false;
  return errors.some((e) => {
    if (!e || typeof e !== 'object') return false;
    const err = e as { message?: unknown; extensions?: { code?: unknown } };
    const code = typeof err.extensions?.code === 'string' ? err.extensions.code : '';
    if (code && SUBGRAPH_UNAVAILABLE_CODES.has(code)) return true;
    const msg = typeof err.message === 'string' ? err.message : '';
    if (SUBGRAPH_UNAVAILABLE_RE.test(msg)) return true;
    // enum-literal: код ошибки валидации протокола Apollo GraphQL
    return (!code || code === 'GRAPHQL_VALIDATION_FAILED') && SUBGRAPH_EXCLUDED_FIELD_RE.test(msg);
  });
}

function isSubgraphUnavailableAxios(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  if (status === 502 || status === 503 || status === 504) return true;
  return status === 400 && isSubgraphUnavailableData(err.response?.data);
}

function stopRecoveryProbe(): void {
  if (probeTimer !== null) {
    clearInterval(probeTimer);
    probeTimer = null;
  }
}

function markAppRecovered(): void {
  const wasUnavailable = appUnavailable.value;
  appUnavailable.value = false;
  stopRecoveryProbe();
  if (wasUnavailable) {
    for (const table of lastWatchedTables) {
      post(bridgeEvent(BridgeEvent.CHANGED, { table }));
    }
    if (!lastWatchedTables.length) {
      post(bridgeEvent(BridgeEvent.CHANGED, { table: '*' }));
    }
  }
}

async function probeAppRecovery(): Promise<void> {
  if (!appUnavailable.value || appRetrying.value) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  appRetrying.value = true;
  try {
    const token = session.isAuth ? await ensureAppToken() : '';
    const body = lastProbeQuery ?? { query: '{ __typename }' };
    const res = await axios.post(
      `${env.BACKEND_URL}/v1/graphql`,
      body,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!isSubgraphUnavailableData(res.data)) {
      markAppRecovered();
    }
  } catch {
    // всё ещё недоступен — попробуем на следующем тике
  } finally {
    appRetrying.value = false;
  }
}

function retryAppHealth(): void {
  void probeAppRecovery();
}

function markAppUnavailable(params: Record<string, unknown>): void {
  const q = String(params.query ?? '');
  if (q && !/^\s*mutation\b/i.test(q)) {
    lastProbeQuery = { query: params.query, variables: params.variables };
  }
  appUnavailable.value = true;
  if (probeTimer === null) {
    // timing: backoff — периодическая проверка восстановления сервера приложения
    probeTimer = setInterval(() => {
      void probeAppRecovery();
    }, 5000);
  }
}

async function runGraphql(params: Record<string, unknown>): Promise<unknown> {
  // Гость на гостевой странице спрашивает приложение без токена: открытые
  // гостю запросы приложение пропускает само (09.12.2026).
  const token = session.isAuth ? await ensureAppToken() : '';
  try {
    const res = await axios.post(
      `${env.BACKEND_URL}/v1/graphql`,
      { query: params.query, variables: params.variables },
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (isSubgraphUnavailableData(res.data)) {
      markAppUnavailable(params);
    } else if (appUnavailable.value) {
      markAppRecovered();
    }
    return res.data;
  } catch (err) {
    if (isSubgraphUnavailableAxios(err)) {
      markAppUnavailable(params);
    }
    throw new Error(t('isolatedApp.error.requestFailed'));
  }
}

/**
 * Запрос рамки к ядру (487-46): стол выполняет его токеном пайщика, только
 * операции из перечня пакета. Права пайщика проверяет ядро.
 */
async function runCore(params: Record<string, unknown>): Promise<unknown> {
  if (!isAllowedCoreRequest(String(params.query), allowedCoreOperations.value)) {
    throw new Error(t('isolatedApp.error.coreOperationDenied'));
  }
  // Гость на гостевой странице спрашивает ядро без токена: открытые гостю
  // чтения (сведения о кооперативе) ядро отдаёт, остальное отклоняет само.
  const memberToken = await resolveAccessToken();
  if (!memberToken && session.isAuth) throw new Error(t('isolatedApp.error.noSession'));
  try {
    const res = await axios.post(
      `${env.BACKEND_URL}/v1/graphql`,
      { query: params.query, variables: params.variables },
      { headers: memberToken ? { Authorization: `Bearer ${memberToken}` } : {} },
    );
    return res.data;
  } catch {
    throw new Error(t('isolatedApp.error.requestFailed'));
  }
}

// ── Подпись документа ────────────────────────────────────────────────────
const signDialog = ref(false);
const signing = ref(false);
const signError = ref('');
// Документ хранится без глубокой реактивности: подписи нужен исходный объект ядра.
const pendingDocument = shallowRef<ZGeneratedDocument | null>(null);
/** Документ с подписями прежних подписантов для встречной подписи, сверенный ядром. */
const pendingCountersign = shallowRef<ISignedDocument2 | null>(null);
let pendingSign: { resolve: (value: unknown) => void; reject: (reason: Error) => void } | null = null;

/**
 * Документ для показа и подписи стол берёт у ядра по хэшу, не у приложения.
 * Встречная подпись: подписи прежних подписантов присылает приложение, ядро
 * сверяет их с оригиналом и возвращает вместе с документом.
 */
async function requestSign(params: Record<string, unknown>): Promise<unknown> {
  const memberToken = await resolveAccessToken();
  if (!memberToken) throw new Error(t('isolatedApp.error.noSession'));
  const url = `${env.BACKEND_URL}/v1/apps-catalog/app-document/${encodeURIComponent(String(params.hash))}`;
  const headers = { Authorization: `Bearer ${memberToken}` };
  let document: ZGeneratedDocument;
  let countersign: ISignedDocument2 | null = null;
  try {
    if (params.countersign) {
      const res = await axios.post<{ document: ZGeneratedDocument; signed: ISignedDocument2 }>(
        `${url}/countersign`,
        { signed: params.countersign },
        { headers },
      );
      document = res.data.document;
      countersign = res.data.signed;
    } else {
      document = (await axios.get<ZGeneratedDocument>(url, { headers })).data;
    }
  } catch {
    throw new Error(t('isolatedApp.sign.loadFailed'));
  }
  // Подпись без окна (04.12.2026): у приложения право `documents.sign`, и
  // документ — его собственный. Согласие пайщик дал на экране приложения.
  // Не вышло подписать — обычное окно с причиной.
  let silentError = '';
  if (await silentSignAllowed(env.BACKEND_URL, props.packageId, String(params.hash), headers)) {
    try {
      return await signWithMemberKey(document, countersign);
    } catch (e) {
      silentError = e instanceof Error ? e.message : t('isolatedApp.sign.failed');
    }
  }
  // Одно окно подписи за раз: новый запрос отклоняет прежний.
  rejectSign();
  pendingDocument.value = document;
  pendingCountersign.value = countersign;
  signError.value = silentError;
  signDialog.value = true;
  return new Promise((resolve, reject) => {
    pendingSign = { resolve, reject };
  });
}

/** Подпись ключом пайщика; встречная — следующей за подписями прежних подписантов. */
function signWithMemberKey(document: ZGeneratedDocument, previous: ISignedDocument2 | null) {
  return previous
    ? signDocument(document, session.username, previous.signatures.length + 1, [previous])
    : signDocument(document, session.username);
}

/** Название документа: из меты шаблона; запасное — имя файла без даты и расширения. */
const signDocTitle = computed(() => {
  const doc = pendingDocument.value;
  if (!doc) return '';
  const metaTitle = (doc.meta as { title?: string } | undefined)?.title;
  if (metaTitle) return metaTitle;
  return String(doc.full_title ?? '').replace(/\.pdf$/i, '').split(' - ')[0];
});

/**
 * Текст документа для просмотра: лист белый в любой теме, масштаб уменьшен —
 * заголовки документа свёрстаны под печатный лист и в окне занимали пол-экрана.
 * Меняется только показ: подписывается документ, а не его вёрстка.
 */
const signDocHtml = computed(() => {
  const html = String(pendingDocument.value?.html ?? '');
  const style = '<style>html{background:#fff}body{zoom:0.8;max-width:860px;margin:0 auto;padding:24px 32px}</style>';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + style) : style + html;
});

async function confirmSign() {
  if (!pendingDocument.value || !pendingSign) return;
  signing.value = true;
  signError.value = '';
  try {
    const signed = await signWithMemberKey(pendingDocument.value, pendingCountersign.value);
    const done = pendingSign;
    pendingSign = null;
    signDialog.value = false;
    done.resolve(signed);
  } catch (e) {
    signError.value = e instanceof Error ? e.message : t('isolatedApp.sign.failed');
  } finally {
    signing.value = false;
  }
}

/**
 * Отказ пайщика: он сам закрыл окно подписи или паспорта. Код отказа доходит
 * до приложения, и оно не сообщает пайщику о его же решении (08.12.2026).
 */
function declinedByMember(message: string): Error {
  return Object.assign(new Error(message), { code: DECLINED_BY_MEMBER });
}

/** Окно закрыто без подписи — приложение получает отказ пайщика. */
function rejectSign() {
  if (!pendingSign) return;
  const refused = pendingSign;
  pendingSign = null;
  pendingDocument.value = null;
  pendingCountersign.value = null;
  refused.reject(declinedByMember(t('isolatedApp.sign.rejected')));
}

// ─── Паспорт пайщика: команда `requirePassport` ───────────────────────────
const { passportDialogOpen, requirePassport: runWithPassport, onPassportSaved } = useRequirePassport();
let pendingPassport: { resolve: (value: unknown) => void; reject: (reason: Error) => void } | null = null;

/**
 * Паспорт есть в профиле — ответ сразу; нет — диалог стола. Диалог сначала
 * сообщает о сохранении и только потом закрывается, поэтому закрытие без
 * сохранения — отказ пайщика.
 */
function requestPassport(): Promise<unknown> {
  rejectPassport();
  return new Promise((resolve, reject) => {
    pendingPassport = { resolve, reject };
    void runWithPassport(() => {
      const done = pendingPassport;
      pendingPassport = null;
      done?.resolve({ ready: true });
    });
  });
}

function rejectPassport() {
  if (!pendingPassport) return;
  const refused = pendingPassport;
  pendingPassport = null;
  refused.reject(declinedByMember(t('isolatedApp.passport.rejected')));
}

watch(passportDialogOpen, (open) => {
  if (!open) rejectPassport();
});

// ─── Реквизиты пайщика: команда `managePaymentMethods` ────────────────────
const paymentMethodsDialogOpen = ref(false);
let pendingPaymentMethods: { resolve: (value: unknown) => void } | null = null;

/**
 * Единое окно управления реквизитами пайщика. Закрытие окна завершает вызов,
 * чтобы приложение обновило список реквизитов через `getPaymentMethods`.
 */
function closePaymentMethods(): void {
  paymentMethodsDialogOpen.value = false;
  if (!pendingPaymentMethods) return;
  const done = pendingPaymentMethods;
  pendingPaymentMethods = null;
  done.resolve({ ready: true });
}

function requestPaymentMethods(): Promise<unknown> {
  if (pendingPaymentMethods) {
    pendingPaymentMethods.resolve({ ready: true });
    pendingPaymentMethods = null;
  }
  return new Promise((resolve) => {
    pendingPaymentMethods = { resolve };
    paymentMethodsDialogOpen.value = true;
  });
}

watch(paymentMethodsDialogOpen, (open) => {
  if (!open) closePaymentMethods();
});

// Окно закрыто любым способом без подписи (кнопка, фон, Escape) — это отказ.
watch(signDialog, (open) => {
  if (!open) rejectSign();
});

const transact = useFrameTransact(() => props.packageId, () => props.title);
const { open: transactOpen, lines: transactLines, busy: transactBusy, error: transactError } = transact;
watch(transactOpen, (open) => {
  if (!open) transact.reject();
});

// ── Страницы приложения ──────────────────────────────────────────────────
const route = useRoute();
const router = useRouter();

/** Имя маршрута страницы приложения: от рабочего стола, которому страница принадлежит. */
function routeName(page: FramePage): string {
  return `${page.workspace || props.workspace}-${page.name}`;
}

/** Предел строки запроса для рамки: ключей и длины значения. */
const QUERY_KEYS_MAX = ROUTE_QUERY_KEYS_MAX;
const QUERY_VALUE_MAX = ROUTE_QUERY_VALUE_MAX;

/**
 * Параметры строки запроса адреса стола (`?matrix_room=…`): ссылки из писем,
 * уведомлений и календаря открывают страницу приложения с нужным объектом,
 * как у встроенных расширений. Только строки, с пределом числа и длины.
 */
function currentQuery(): Record<string, string> {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(route.query)) {
    if (Object.keys(query).length >= QUERY_KEYS_MAX) break;
    if (typeof value === 'string' && value.length <= QUERY_VALUE_MAX) query[key] = value;
  }
  return query;
}

/** Открытая страница приложения и параметры её адреса; `null` — приложение одностраничное. */
function currentPage(): { page: string; params: Record<string, string>; query: Record<string, string> } | null {
  if (props.fixedPage) return { page: props.fixedPage.page, params: { ...props.fixedPage.params }, query: {} };
  if (!props.workspace || !props.pages?.length) return null;
  const page = props.pages.find((item) => routeName(item) === route.name);
  if (!page) return null;
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(route.params)) {
    if (key !== 'coopname' && typeof value === 'string') params[key] = value;
  }
  return { page: page.name, params, query: currentQuery() };
}

/**
 * Переход на страницу стола ядра из перечня: рамка покидает экран, ответ — `null`.
 * Для `signin`/`signup` запоминаем текущий адрес (с параметрами действия приложения
 * из `returnQuery`), чтобы после входа или регистрации вернуть человека к начатому.
 */
async function navigateDesktop(name: string, returnQuery?: Record<string, string>): Promise<null> {
  const isAuthPage = name === 'signin' || name === 'signup';
  if (isAuthPage) {
    const mergedQuery = { ...currentQuery(), ...(returnQuery ?? {}) };
    const returnHref = route.name
      ? router.resolve({ name: route.name, params: route.params, query: mergedQuery }).href
      : route.fullPath;
    rememberReturnAfterAuth(returnHref);
  }
  try {
    await router.push({
      name,
      params: { coopname: route.params.coopname },
      ...(!isAuthPage && returnQuery && Object.keys(returnQuery).length ? { query: returnQuery } : {}),
    });
  } catch {
    throw new Error(t('isolatedApp.error.unknownPage', { page: name }));
  }
  return null;
}

async function navigate(params: Record<string, unknown>): Promise<unknown> {
  const target = navigateTarget(props.pages ?? [], String(params.page));
  if (target && 'desktop' in target) {
    return navigateDesktop(target.desktop, params.query as Record<string, string> | undefined);
  }
  const page = target?.page;
  if (!props.workspace || !page) throw new Error(t('isolatedApp.error.unknownPage', { page: String(params.page) }));
  try {
    await router.push({
      name: routeName(page),
      params: { ...(params.params as Record<string, string>), coopname: route.params.coopname },
      // Строка запроса страницы (вкладка, отбор) — в адресе стола, как прежде на столе.
      query: (params.query as Record<string, string> | undefined) ?? {},
    });
  } catch {
    throw new Error(t('isolatedApp.error.unknownPage', { page: page.name }));
  }
  return currentPage();
}

// Рамка одна на все страницы приложения: смену страницы стол сообщает ей событием.
// Клиент службы и заголовок объекта принадлежат странице: новая страница
// открывается без них, пока приложение не пришлёт свои.
watch(
  () => [route.name, JSON.stringify(route.params), JSON.stringify(route.query)],
  () => {
    // Рамка вкладки и окна показывает свою страницу: переходы стола её не касаются.
    if (props.fixedPage) return;
    // Скрытое окно набора: стол ушёл на другие страницы, страница приложения та же.
    if (props.hidden) return;
    postRoute();
  },
);

/** Ключ страницы, которую рамка показывает: повторный показ той же страницы её не сбрасывает. */
let shownRoute = '';

/** Новая страница приложения: клиент службы и заголовок прежней снимаются, рамка получает страницу. */
function postRoute(): void {
  const page = currentPage();
  const key = JSON.stringify(page);
  if (key === shownRoute) return;
  shownRoute = key;
  clearEmbed();
  clearTitle();
  if (lastActions) lastActions = { ...lastActions, title: undefined };
  if (page) post(bridgeEvent(BridgeEvent.ROUTE, page));
}

// Вкладка участка открыта для другого участка: рамка получает новую страницу событием.
watch(
  () => JSON.stringify(props.fixedPage ?? null),
  () => {
    const page = currentPage();
    if (props.fixedPage && page) post(bridgeEvent(BridgeEvent.ROUTE, page));
  },
);

// ── Кнопки действий в шапке ──────────────────────────────────────────────
const { registerAction, unregisterAction } = useHeaderActions();
let shownActions: string[] = [];

// Номер экземпляра рамки: стол пересоздаёт рамку при смене адреса, и
// старый экземпляр снимает при размонтировании только свои кнопки, не
// одноимённые кнопки нового (487-42).
const instance = nextFrameInstance();

function actionId(id: string): string {
  return `app-frame-${props.packageId}-${instance}-${id}`;
}

/** Заголовок шапки задан этой рамкой: снимается только он, чужой заголовок не трогается. */
let titleShown = false;

function clearTitle() {
  if (!titleShown) return;
  desktop.clearPageTitleOverride();
  titleShown = false;
}

/**
 * Шапка страницы приложения: кнопки действий и заголовок открытого объекта.
 * Без заголовка шапка показывает название страницы из манифеста.
 */
/** Последние кнопки и заголовок приложения: скрытое окно возвращает их в шапку при показе. */
let lastActions: Record<string, unknown> | null = null;

function setActions(params: Record<string, unknown>): unknown {
  lastActions = params;
  // Скрытое окно не трогает шапку чужого стола: кнопки встанут при показе.
  if (props.hidden) return { shown: (params.actions as BridgeAction[]).length };
  if (typeof params.title === 'string') {
    desktop.setPageTitleOverride(params.title);
    titleShown = true;
  } else clearTitle();
  for (const id of shownActions) unregisterAction(id);
  const actions = params.actions as BridgeAction[];
  shownActions = actions.map((action) => actionId(action.id));
  actions.forEach((action, index) => {
    registerAction({
      id: actionId(action.id),
      component: BridgeActionButton,
      order: index + 1,
      props: {
        action,
        // Пункт меню кнопки (фильтр по состоянию) — вместе с именем кнопки.
        onPress: (id: string, item?: string) => post(actionPressEvent(id, item)),
      },
    });
  });
  return { shown: actions.length };
}

// ── Живое обновление ─────────────────────────────────────────────────────
// Таблицы приложения слушает стол: подписка на ленту изменений у него одна на
// все экраны. Сигнал по таблице стол передаёт рамке, рамка перечитывает экран.
let watching: Array<{ dispose: () => void }> = [];

function stopWatching() {
  for (const handle of watching) handle.dispose();
  watching = [];
}

function watchTables(params: Record<string, unknown>): unknown {
  // Таблицы цепи — только из перечня пакета (487-46): чужие таблицы ядра рамке не сигналятся.
  const chain = (params.chain as string[] | undefined) ?? [];
  const allowed = allowedChainTables.value;
  if (chain.some((table) => !allowed.includes(table))) throw new Error(t('isolatedApp.error.chainTableDenied'));
  stopWatching();
  const tables = [...(params.tables as string[]), ...chain];
  lastWatchedTables = tables;
  watching = tables.map((table) =>
    registerLiveReload([liveTableRef(table, props.packageId)], () => post(bridgeEvent(BridgeEvent.CHANGED, { table }))),
  );
  return { watching: tables.length };
}

// ── Клиент внешней службы ────────────────────────────────────────────────
/** Запасной срок отрисовки клиента: клиент Matrix не всегда шлёт `load`, мс. */
const EMBED_LOAD_FALLBACK_MS = 5_000;

const embedSrc = ref<string | null>(null);
const embedLoaded = ref(false);
let embedTimer: number | null = null;
/** Адреса клиентов служб от ядра: на время жизни рамки ядро не переспрашивается. */
const embedBases = new Map<string, string>();

/** Адрес клиента службы называет ядро: пакету выдан порт службы и служба настроена. */
async function embedBase(service: string): Promise<string> {
  const known = embedBases.get(service);
  if (known) return known;
  const coords = packageCoords(props.packageId);
  const memberToken = await resolveAccessToken();
  if (!coords || !memberToken) throw new Error(t('isolatedApp.error.noSession'));
  try {
    const res = await axios.get<{ url: string }>(
      `${env.BACKEND_URL}/v1/apps-catalog/app-embed/${encodeURIComponent(coords.scope)}/${encodeURIComponent(coords.name)}/${encodeURIComponent(service)}`,
      { headers: { Authorization: `Bearer ${memberToken}` } },
    );
    embedBases.set(service, res.data.url);
    return res.data.url;
  } catch {
    throw new Error(t('isolatedApp.error.embedUnavailable', { service }));
  }
}

function stopEmbedTimer() {
  if (embedTimer !== null) window.clearTimeout(embedTimer);
  embedTimer = null;
}

function onEmbedLoaded() {
  stopEmbedTimer();
  embedLoaded.value = true;
}

function clearEmbed() {
  stopEmbedTimer();
  embedSrc.value = null;
  embedLoaded.value = false;
}

async function embed(params: Record<string, unknown>): Promise<unknown> {
  if (params.service === null) {
    clearEmbed();
    return { shown: false };
  }
  const next = embedSource(await embedBase(params.service as string), params.hash as string | null);
  if (next !== embedSrc.value) {
    stopEmbedTimer();
    embedLoaded.value = false;
    embedSrc.value = next;
    // timing: timeout — страховка: клиент службы без события load (запрет показа в рамке, сеть) показывается по сроку, а не остаётся под заставкой
    embedTimer = window.setTimeout(onEmbedLoaded, EMBED_LOAD_FALLBACK_MS);
  }
  return { shown: true };
}

/** Ссылка в новой вкладке: у рамки нет права открывать окна. */
function openExternal(params: Record<string, unknown>): unknown {
  window.open(params.url as string, '_blank', 'noopener,noreferrer');
  return { opened: true };
}

/**
 * Текст в буфер обмена: у рамки нет доступа к буферу. `silent` — сообщение о
 * копировании показывает приложение само (подмена буфера в рамке), второго
 * тоста стол не добавляет.
 */
async function copyText(params: Record<string, unknown>): Promise<unknown> {
  try {
    await copyToClipboard(params.text as string);
  } catch {
    throw new Error(t('isolatedApp.error.copyFailed'));
  }
  if (params.silent !== true) SuccessAlert(t('isolatedApp.copied'));
  return { copied: true };
}

// ── Камера: команда `scan` ───────────────────────────────────────────────
const scanOpen = ref(false);
const scanFormats = ref<string[]>([...SCAN_DEFAULT_FORMATS]);
const scanHint = ref<string | null>(null);
let pendingScan: { resolve: (value: unknown) => void } | null = null;

/** Окно закрыто без кода: рамка получает `code: null` — пайщик передумал, это не ошибка. */
function settleScan(code: string | null) {
  const done = pendingScan;
  pendingScan = null;
  done?.resolve({ code });
}

/**
 * Код с камеры для рамки — только по праву пакета `device.camera`. Одно
 * окно за раз: новый запрос закрывает прежний без кода.
 */
function requestScan(params: Record<string, unknown>): Promise<unknown> {
  if (!frameCameraAllowed(frameCapabilitiesOf(props.packageId))) {
    return Promise.reject(new Error(t('isolatedApp.error.cameraDenied')));
  }
  settleScan(null);
  scanFormats.value = params.formats as string[];
  scanHint.value = (params.hint as string | null) ?? null;
  scanOpen.value = true;
  return new Promise((resolve) => {
    pendingScan = { resolve };
  });
}

function onScanned(code: string) {
  settleScan(code);
  scanOpen.value = false;
}

watch(scanOpen, (open) => {
  if (!open) settleScan(null);
});

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, idx) => bytes[idx] === b);
}

function safePdfFilename(title: unknown): string {
  const cleaned = String(title ?? 'document')
    .replace(/\.pdf$/i, '')
    .replace(/[^A-Za-zА-Яа-яЁё0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return `${cleaned || 'document'}.pdf`;
}

function tryDownloadPdfOnly(payload: Record<string, unknown> | undefined): boolean {
  if (payload?.pdfOnly !== true || !payload.rawDocument || typeof payload.rawDocument !== 'object') {
    return false;
  }
  const raw = payload.rawDocument as { binary?: unknown; full_title?: unknown };
  const bytes = Uint8Array.from(atob(String(raw.binary ?? '')), (c) => c.charCodeAt(0));
  if (!isPdfBytes(bytes)) throw new Error('not a pdf');
  saveBlob(new Blob([bytes], { type: 'application/pdf' }), safePdfFilename(raw.full_title));
  return true;
}

/**
 * Сохранить документ на компьютер пайщика:
 * - если передан `pdfOnly: true` (например, печатная форма банковской операции
 *   без подписей `.coopsig`), сверяем заголовок `%PDF-` и сохраняем PDF-файл;
 * - иначе собираем стандартный zip-архив документа (PDF + `.coopsig`).
 */
async function downloadDocument(params: Record<string, unknown>): Promise<unknown> {
  try {
    if (tryDownloadPdfOnly(params.document as Record<string, unknown> | undefined)) {
      return { saved: true };
    }
    const { blob, archiveName } = await prepareDocumentArchive(params.document as IDocumentAggregate);
    saveBlob(blob, `${archiveName}.zip`);
    return { saved: true };
  } catch {
    throw new Error(t('isolatedApp.error.downloadFailed'));
  }
}

/**
 * Сообщение приложения пайщику — системным тостом стола, как у самого стола.
 * Ошибка приложения уже сформулирована для пайщика: стол её не дополняет.
 */
function notify(params: Record<string, unknown>): unknown {
  const message = params.message as string;
  if (params.kind === BridgeNotifyKind.SUCCESS) SuccessAlert(message);
  else FailAlert(message);
  return { shown: true };
}

/** Права пайщика на стол пакета: роль и права из таблицы прав приложения. */
function frameGrants(): string[] {
  const workspace = (desktop.currentDesktop?.workspaces ?? []).find((ws) => ws.name === props.workspace);
  return [...(((workspace as { grants?: string[] | null } | undefined)?.grants) ?? [])];
}

/**
 * Права заново: стол перечитывает список фронтов вместе с правами пакета
 * (тот же проход, что после подписки), меню стола обновляется.
 */
async function refreshGrants(): Promise<{ grants: string[] }> {
  await runRemotePass(router);
  return { grants: frameGrants() };
}

/** Реквизиты кооператива для ответа `init`; реквизиты ещё не загружены — поля нет. */
function frameCooperative() {
  const vars = system.info.vars;
  if (!vars) return undefined;
  return {
    name: vars.name ?? '',
    short_abbr: vars.short_abbr ?? '',
    full_abbr_genitive: vars.full_abbr_genitive ?? '',
    is_branched: !!system.info.cooperator_account?.is_branched,
  };
}

// Место страницы изменилось (меню стола, размер окна браузера): рамка во весь
// экран переставляет страницу приложения (09.12.2026).
watch(
  () => props.layoutBox,
  () => {
    const layout = fullFrame.value ? currentLayout() : null;
    if (layout) post(bridgeEvent(BridgeEvent.LAYOUT, layout));
  },
  { deep: true },
);

/** Ответ рамке на `init`: кто пайщик, кооператив, тема, страница. */
function initReply() {
  return {
    packageId: props.packageId,
    username: session.username,
    coopname: system.info.coopname,
    theme: themeForFrame(),
    route: currentPage(),
    // Права пайщика на стол пакета и роль (487-46): «Стол заказов» показывает
    // кнопки и запросы по правам из таблицы прав приложения, как на столе.
    grants: frameGrants(),
    chairman: session.isChairman,
    council: session.isMember,
    // Символы и точность токенов кооператива: суммы в рамке — в тех же единицах.
    symbols: { ...(system.info.symbols ?? {}) },
    // Ключ карт — только приложению с правом рамки `maps.yandex` (04.12.2026).
    maps: frameMapsInit(frameCapabilitiesOf(props.packageId), env.YANDEX_MAPS_API_KEY),
    // Реквизиты кооператива для текстов приложения: «Кооперативный участок»
    // пишет название кооператива в вопросы собрания (08.12.2026).
    cooperative: frameCooperative(),
  };
}

const registeredSubItemParents = new Set<string>();

/** Подпункты левого меню под страницей приложения (например, избранные объекты). */
function setMenuSubItems(params: Record<string, unknown>): unknown {
  const parentName = String(params.parent);
  const target = navigateTarget(props.pages ?? [], parentName);
  const parentPage = target && 'page' in target ? target.page : null;
  if (!props.workspace || !parentPage) {
    throw new Error(t('isolatedApp.error.unknownPage', { page: parentName }));
  }
  const parentRoute = routeName(parentPage);
  const rawItems = (params.items as BridgeMenuSubItem[]) ?? [];
  const coopname = String(route.params.coopname ?? system.info.coopname ?? '');
  const railItems: RailItem[] = [];
  for (const item of rawItems) {
    const dest = navigateTarget(props.pages ?? [], item.page);
    const destPage = dest && 'page' in dest ? dest.page : null;
    if (!destPage) continue;
    railItems.push({
      key: item.key,
      label: item.label,
      route: {
        name: routeName(destPage),
        params: { ...(item.params ?? {}), coopname },
        ...(item.query && Object.keys(item.query).length ? { query: item.query } : {}),
      },
    });
  }
  if (railItems.length) {
    registerMenuSubItems(parentRoute, ref(railItems));
    registeredSubItemParents.add(parentRoute);
  } else {
    unregisterMenuSubItems(parentRoute);
    registeredSubItemParents.delete(parentRoute);
  }
  return { count: railItems.length };
}

/** Исполнители команд моста; команда вне перечня — запрос подписи документа. */
const HANDLERS: Partial<Record<BridgeRequest['method'], (params: Record<string, unknown>) => unknown>> = {
  init: (params) => {
    // Приложение держит страницу на месте рамки само: окно набора стоит во
    // весь экран, обрезанное по месту страницы (09.12.2026).
    const full = Boolean(params.fullFrame) && Boolean(props.pooled) && Boolean(props.layoutBox);
    if (props.pooled) setFrameFull(props.packageId, full);
    return { ...initReply(), ...(full ? { layout: currentLayout() } : {}) };
  },
  graphql: runGraphql,
  core: runCore,
  grants: refreshGrants,
  navigate,
  setActions,
  setMenuSubItems,
  watch: watchTables,
  embed,
  openExternal,
  copy: copyText,
  scan: requestScan,
  download: downloadDocument,
  notify,
  transact: (params) => transact.request(params),
  requirePassport: requestPassport,
  managePaymentMethods: requestPaymentMethods,
  close: () => {
    emit('close');
    return null;
  },
  // Затемнение вокруг рамки держит набор окон; окно на месте страницы и окно
  // поверх стола затемнение не ставят: второе и так занимает весь экран.
  backdrop: (params) => {
    if (props.pooled) setFrameBackdrop(props.packageId, Boolean(params.on) && !props.hidden);
    return null;
  },
  // Страница приложения грузится: полоса загрузки в области приложения,
  // как на страницах стола. Скрытое окно полосу не включает.
  loading: (params) => {
    frameLoading(Boolean(params.on) && !props.hidden);
    return null;
  },
};

async function execute(request: BridgeRequest): Promise<unknown> {
  const handler = HANDLERS[request.method];
  // Скрытое окно: подпись, операция и камера требуют глаз пайщика (слово владельца 04.12.2026).
  if (hiddenFrameRefuses(Boolean(props.hidden), request.method, Boolean(handler))) throw new Error(t('isolatedApp.error.hiddenFrame'));
  return handler ? handler(request.params) : requestSign(request.params);
}

/** Ответ рамке. Происхождение рамки непрозрачное, поэтому адресат — `*`; секретов в ответах нет. */
function reply(id: string | number, payload: { result: unknown } | { error: { message: string; code?: string } }) {
  post({ coopBridge: BRIDGE_MARK, id, ...payload });
}

/** Сообщение рамке. Копия через JSON отбрасывает реактивные обёртки и объекты классов. */
function post(message: Record<string, unknown>) {
  const data = JSON.parse(JSON.stringify(message)) as unknown;
  frameEl.value?.contentWindow?.postMessage(data, '*');
}

async function onMessage(event: MessageEvent) {
  // Только своя рамка: сообщения других окон и рамок не исполняются.
  if (!frameEl.value || event.source !== frameEl.value.contentWindow) return;
  const request = parseBridgeRequest(event.data);
  if ('refusal' in request) {
    if (request.refusal === 'notBridge' || request.id === undefined) return;
    const message =
      request.refusal === 'unknownMethod'
        ? t('isolatedApp.error.unknownMethod', { method: request.method ?? '' })
        : t('isolatedApp.error.badRequest');
    reply(request.id, { error: { message } });
    return;
  }
  reveal.request(request.method);
  try {
    reply(request.id, { result: await execute(request) });
    if (request.method === 'init') reveal.initAnswered();
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    reply(request.id, {
      error: { message: e instanceof Error ? e.message : String(e), ...(typeof code === 'string' ? { code } : {}) },
    });
  }
}

// Тема стола сменилась — рамка получает новые токены: приложение в рамке
// переключает тему вместе со столом (487-42). Признак темы — атрибут
// data-theme на <html>, его меняет переключатель темы стола.
let themeObserver: MutationObserver | null = null;
/**
 * Открытая рамка держит новую версию до «Обновить»; скрытое окно набора
 * открытым не считается — новая версия встаёт к следующему показу.
 */
let countedOpen = false;
function markOpen(open: boolean): void {
  if (open === countedOpen) return;
  countedOpen = open;
  if (open) frames.opened(props.packageId);
  else frames.closed(props.packageId);
}

/** Окно скрыто: окна подписи, операции и камеры закрываются, шапка чужого стола очищается. */
/**
 * Полоса загрузки в области приложения: работает непрерывно с момента открытия
 * рамки до её готовности (`!painted`), при загрузке `embed` и по команде моста
 * `loading`. Показывается, если загрузка длится дольше задержки (быстрый
 * переход из кэша — без полосы, как на страницах стола).
 */
const bridgeBusy = ref(false);
const frameBusy = ref(false);
let frameBusyTimer: ReturnType<typeof setTimeout> | null = null;

function setBarBusy(on: boolean): void {
  if (on) {
    if (frameBusy.value || frameBusyTimer !== null) return;
    // timing: ui — полоса только для загрузки длиннее задержки, быстрые переходы её не показывают
    frameBusyTimer = setTimeout(() => {
      frameBusyTimer = null;
      frameBusy.value = true;
    }, PAGE_LOADING_DELAY_MS);
    return;
  }
  if (frameBusyTimer !== null) clearTimeout(frameBusyTimer);
  frameBusyTimer = null;
  frameBusy.value = false;
}

const frameLoadingActive = computed(
  () => !props.hidden && (!painted.value || Boolean(embedSrc.value && !embedLoaded.value) || bridgeBusy.value),
);

watch(frameLoadingActive, (on) => setBarBusy(on), { immediate: true });

function frameLoading(on: boolean): void {
  bridgeBusy.value = on;
}

function onHidden(): void {
  frameLoading(false);
  if (props.pooled) setFrameBackdrop(props.packageId, false);
  rejectSign();
  transactOpen.value = false;
  closePaymentMethods();
  settleScan(null);
  for (const id of shownActions) unregisterAction(id);
  shownActions = [];
  if (titleShown) {
    desktop.clearPageTitleOverride();
    titleShown = false;
  }
  markOpen(false);
}

/** Окно снова видно: кнопки и заголовок приложения возвращаются, рамка получает открытую страницу. */
function onShown(): void {
  markOpen(true);
  if (lastActions) setActions(lastActions);
  if (!props.fixedPage) postRoute();
}

watch(
  () => Boolean(props.hidden),
  (hidden) => (hidden ? onHidden() : onShown()),
);

// Пайщик нажал на затемнение стола: окно, открывшее диалог, закрывает его.
watch(frameBackdropClicks, () => {
  if (props.pooled && frameBackdrop() === props.packageId) post(bridgeEvent(BridgeEvent.BACKDROP_CLICK, null));
});

onMounted(() => {
  // Рамка открыта: новая версия приложения ждёт «Обновить», а не встаёт сама.
  markOpen(!props.hidden);
  shownRoute = JSON.stringify(currentPage());
  window.addEventListener('message', onMessage);
  themeObserver = new MutationObserver(() => post(bridgeEvent(BridgeEvent.THEME, themeForFrame())));
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
});
onBeforeUnmount(() => {
  stopRecoveryProbe();
  reveal.dispose();
  frameLoading(false);
  setBarBusy(false);
  if (props.pooled) setFrameBackdrop(props.packageId, false);
  markOpen(false);
  window.removeEventListener('message', onMessage);
  themeObserver?.disconnect();
  themeObserver = null;
  rejectSign();
  closePaymentMethods();
  settleScan(null);
  // Кнопки приложения не остаются в шапке другого рабочего стола.
  for (const id of shownActions) unregisterAction(id);
  shownActions = [];
  for (const parentRoute of registeredSubItemParents) unregisterMenuSubItems(parentRoute);
  registeredSubItemParents.clear();
  clearTitle();
  stopWatching();
  stopEmbedTimer();
});
</script>

<style scoped>
.isolated-frame {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 0;
}

/* Окно набора заполняет место метки страницы целиком. */
.isolated-frame--pooled {
  height: 100%;
}

.isolated-frame--pooled .isolated-frame__view {
  min-height: 0;
}

/*
 * Рамка во весь экран (09.12.2026): окно набора занимает весь экран, стол
 * обрезает его по месту страницы. Полоса загрузки и клиент внешней службы
 * стоят на месте страницы (переменные места задаёт набор окон), сама рамка
 * приложения — во весь экран.
 */
.isolated-frame--full {
  position: relative;
}

.isolated-frame--full .isolated-frame__view {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.isolated-frame--full .isolated-frame__embed,
.isolated-frame--full .isolated-frame__unavailable,
.isolated-frame--full > :deep(.page-loading-bar--contained) {
  position: absolute;
  top: var(--frame-top, 0px);
  left: var(--frame-left, 0px);
  width: var(--frame-width, 100%);
  right: auto;
}

.isolated-frame--full .isolated-frame__embed,
.isolated-frame--full .isolated-frame__unavailable {
  height: var(--frame-height, 100%);
  bottom: auto;
}

/* Рамка грузится скрытой и без места в потоке: каркас стоит на её месте. */
.isolated-frame__view--pending {
  position: absolute;
  visibility: hidden;
}

.isolated-frame__view {
  flex: 1 1 auto;
  width: 100%;
  min-height: calc(100vh - var(--p-10) - var(--p-8));
  border: 0;
  background: var(--p-canvas);
}

.isolated-frame__unavailable {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--p-6);
  background: var(--p-canvas);
}

.isolated-frame__unavailable-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--p-3);
  max-width: 420px;
  text-align: center;
}

.isolated-frame__unavailable-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: var(--p-r-lg);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  color: var(--p-ink-3);
}

.isolated-frame__unavailable-title {
  font-size: var(--p-fs-h4, 18px);
  font-weight: 600;
  color: var(--p-ink);
}

.isolated-frame__unavailable-body {
  font-size: var(--p-fs-body-sm);
  line-height: 1.5;
  color: var(--p-ink-2);
}


.isolated-frame__consent {
  margin: 0;
  padding-left: var(--p-5);
}

/* Окно подписи: значок пера в мягком зелёном круге и заголовок. */
.sign-head {
  display: flex;
  align-items: center;
  gap: var(--p-3);
}

.sign-head__mark {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: var(--p-8);
  height: var(--p-8);
  border-radius: var(--p-r-pill);
  background: var(--p-primary-soft);
  color: var(--p-primary);
}

.sign-head__title {
  font-size: var(--p-fs-h2);
  font-weight: 600;
  letter-spacing: var(--p-ls-h2);
  color: var(--p-ink);
}

/* Лист документа на холсте окна. */
.sign-sheet {
  display: flex;
  justify-content: center;
}

.sign-sheet__page {
  width: 100%;
  height: calc(100vh - 260px);
  min-height: 360px;
  border: none;
  background: var(--p-surface);
}
</style>
