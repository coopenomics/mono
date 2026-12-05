import { Zeus } from '@coopenomics/sdk';
import { t } from 'src/shared/i18n';
import { formatDateToLocalTimezone } from 'src/shared/lib/utils/dates/timezone';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import { type CatalogApp, awaitsFirstPayment, runsAfterCancel } from 'src/entities/CatalogApp';

/**
 * Подписи приложения каталога — одни на карточку витрины, страницу
 * приложения и список установленных: цена, пробный срок и состояние
 * подписки читаются везде одинаково.
 */

export const formatRub = (rub: number): string => new Intl.NumberFormat('ru-RU').format(rub);

export const formatDay = (iso?: string | null): string =>
  iso ? formatDateToLocalTimezone(iso, 'DD.MM.YYYY') : '—';

/** «360 ₽ в месяц» либо «Бесплатно» при нулевой цене. */
export function catalogAppPrice(app: Pick<CatalogApp, 'rubPerMonth'>): string {
  return app.rubPerMonth > 0
    ? t('catalogApp.price.perMonth', { amount: formatRub(app.rubPerMonth) })
    : t('catalogApp.price.free');
}

/** Действующая платная подписка: ждёт первого списания, подключена или выключена на узле. */
function activeState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } {
  // Оплата вперёд: до первого списания приложение не ставится.
  if (awaitsFirstPayment(app.subscription)) return { label: t('catalogApp.state.awaitsPayment'), variant: 'warn' };
  return app.enabled
    ? { label: t('catalogApp.state.connected'), variant: 'pos' }
    : { label: t('catalogApp.state.disabled'), variant: 'warn' };
}

/** Отменённая подписка дорабатывает оплаченный период (29.11.2026): «Отменена · работает до …». */
function cancelledState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } | null {
  const s = app.subscription;
  return s && runsAfterCancel(s)
    ? { label: t('catalogApp.state.cancelledUntil', { date: formatDay(s.expiresAt) }), variant: 'warn' }
    : null;
}

/**
 * Одна пометка состояния: ждёт согласия на права, пробный период до даты,
 * подключено, выключено, не оплачено. Без подписки пометки нет — витрина говорит ценой.
 */
export function catalogAppState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } | null {
  const s = app.subscription;
  if (!s) return null;
  // Запрос новых прав ядра ждёт ответа председателя: это важнее срока подписки.
  if (app.rightsPending && s.status !== Zeus.ProviderAppSubscriptionStatus.EXPIRED) {
    return { label: t('catalogApp.state.awaitsConsent'), variant: 'warn' };
  }
  switch (s.status) {
    case Zeus.ProviderAppSubscriptionStatus.TRIAL:
      return app.enabled
        ? { label: t('catalogApp.state.trialUntil', { date: formatDay(s.trialEndsAt ?? s.expiresAt) }), variant: 'info' }
        : { label: t('catalogApp.state.disabled'), variant: 'warn' };
    case Zeus.ProviderAppSubscriptionStatus.ACTIVE:
      return activeState(app);
    case Zeus.ProviderAppSubscriptionStatus.EXPIRED:
      return { label: t('catalogApp.state.unpaid'), variant: 'neg' };
    case Zeus.ProviderAppSubscriptionStatus.CANCELLED:
      return cancelledState(app);
    default:
      return null;
  }
}

/**
 * Состояние обновления на странице приложения (слово владельца 04.12.2026):
 * обновление идёт само — стол показывает его ход; ждёт председателя — его
 * ответ; не удалось или ещё не начато — кнопку.
 *
 *  - `upToDate` — установлена версия каталога;
 *  - `updating` — узел устанавливает новую версию (`phase` — шаг; `check` — узел
 *    сверяет версию с каталогом по кнопке «Обновить»);
 *  - `awaitsConsent` — новая версия запрашивает права сверх согласия председателя;
 *  - `failed` — попытка не удалась (`reason`), узел повторит её сам;
 *  - `afterEnable` — приложение выключено: новая версия установится после включения;
 *  - `available` — новая версия в каталоге, узел установит её ближайшей проверкой.
 */
export type CatalogAppUpdateState =
  | { kind: 'upToDate' }
  | { kind: 'updating'; version: string; phase: CatalogAppInstallPhase }
  | { kind: 'awaitsConsent'; version: string }
  | { kind: 'failed'; version: string; reason: CatalogAppInstallFailureReason }
  | { kind: 'afterEnable'; version: string }
  | { kind: 'available'; version: string };

export type CatalogAppInstallPhase = Zeus.CatalogAppInstallPhase;
export type CatalogAppInstallFailureReason = Zeus.CatalogAppInstallFailureReason;

/** Шаги установки версии в порядке оркестратора; сверка версии с каталогом идёт до них отдельной строкой. */
export function installPhaseSteps(): CatalogAppInstallPhase[] {
  const P = Zeus.CatalogAppInstallPhase;
  return [P.PULL, P.START, P.HEALTH, P.FRONTEND];
}

/** Подпись шага установки: «Загрузка приложения из каталога», «Запуск новой версии»… */
export function installPhaseLabel(phase: CatalogAppInstallPhase): string {
  return t(`catalogApp.update.phase.${String(phase).toLowerCase()}`);
}

/** Причина неудачной установки для председателя. */
export function installFailureText(reason: CatalogAppInstallFailureReason): string {
  return t(`catalogApp.update.reason.${String(reason).toLowerCase()}`);
}

/** Версии приложения на странице: установленная на узле, действующая в каталоге и состояние обновления. */
export interface CatalogAppVersions {
  installed: string | null;
  latest: string | null;
  /** Подпись строки «Обновление»; пусто — сравнивать нечего (не установлено или каталог молчит). */
  update: string | null;
}

type VersionsSource = Pick<CatalogApp, 'installedVersion' | 'lastActiveVersion' | 'rightsPending'> &
  Partial<Pick<CatalogApp, 'installProgress' | 'installFailure' | 'enabled'>>;

/**
 * Состояние обновления по строке витрины. Идущая установка важнее всего:
 * узел уже работает. Шаг «сверяет» без версии относится к версии каталога.
 * Неудача по версии, которая уже стоит, устарела и не показывается.
 */
function updateState(app: VersionsSource, installed: string, latest: string): CatalogAppUpdateState {
  const progress = app.installProgress;
  if (progress) {
    // Сверка по «Обновить» версии ещё не знает: она ищет версию каталога.
    const target = progress.version ?? latest;
    if (target !== installed) return { kind: 'updating', version: target, phase: progress.phase };
  }
  if (installed === latest) return { kind: 'upToDate' };
  if (app.rightsPending) return { kind: 'awaitsConsent', version: latest };
  const failure = app.installFailure;
  if (failure && failure.version !== installed) return { kind: 'failed', version: failure.version, reason: failure.reason };
  if (app.enabled === false) return { kind: 'afterEnable', version: latest };
  return { kind: 'available', version: latest };
}

/**
 * Неудача первой установки для экрана хода (487-56, находка С8): приложение
 * ещё не получено узлом, новой попытки нет. `null` — показывать нечего.
 */
export function firstInstallFailure(
  app: Pick<CatalogApp, 'installed'> & Partial<Pick<CatalogApp, 'installProgress' | 'installFailure'>>,
): { version: string; reason: CatalogAppInstallFailureReason } | null {
  if (app.installed || app.installProgress) return null;
  return app.installFailure ? { version: app.installFailure.version, reason: app.installFailure.reason } : null;
}

/** Подпись строки «Обновление» по состоянию. */
function updateLabel(state: CatalogAppUpdateState): string {
  switch (state.kind) {
    case 'upToDate':
      return t('catalogApp.info.upToDate');
    case 'updating':
      return t('catalogApp.info.updating', { version: state.version });
    case 'awaitsConsent':
      return t('catalogApp.info.updateAwaitsRights', { version: state.version });
    case 'failed':
      return t('catalogApp.info.updateFailed', { version: state.version });
    case 'afterEnable':
      return t('catalogApp.info.updateAfterEnable', { version: state.version });
    case 'available':
      return t('catalogApp.info.updateAvailable', { version: state.version });
  }
}

/**
 * Версии для председателя (слово владельца 01.12.2026): установленная версия
 * может отставать от версии в каталоге — обновление с новыми правами ждёт
 * согласия председателя. Версию в каталоге даёт «о пакете» (обычный узел
 * перечня пакетов не видит), на узле оператора — ещё и строка витрины.
 */
export function catalogAppVersions(app: VersionsSource, aboutVersion?: string | null): CatalogAppVersions {
  const installed = app.installedVersion ?? null;
  const latest = aboutVersion || app.lastActiveVersion || null;
  const state = catalogAppUpdateState(app, aboutVersion);
  return { installed, latest, update: state ? updateLabel(state) : null };
}

/** Состояние обновления; пусто — сравнивать нечего (не установлено или каталог молчит). */
export function catalogAppUpdateState(app: VersionsSource, aboutVersion?: string | null): CatalogAppUpdateState | null {
  const installed = app.installedVersion ?? null;
  const latest = aboutVersion || app.lastActiveVersion || null;
  return installed && latest ? updateState(app, installed, latest) : null;
}

/**
 * Издатель приложения: сокращённое наименование кооператива из «о пакете»
 * (ПК «ВОСХОД»); пока каталог не ответил — учётное имя из строки витрины.
 */
export function catalogAppPublisher(
  app: Pick<CatalogApp, 'publisher'>,
  about?: { publisher?: string | null } | null,
): string {
  return about?.publisher || app.publisher;
}
