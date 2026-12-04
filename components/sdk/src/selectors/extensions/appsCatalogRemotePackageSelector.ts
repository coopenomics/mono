import type { MakeAllFieldsRequired } from '../../utils/MakeAllFieldsRequired'
import { type ModelTypes, Selector, type ValueTypes } from '../../zeus/index'

/** Подписка кооператива на приложение каталога: состояние, пробный срок, ближайшее списание. */
const rawAppsCatalogSubscriptionSelector = {
  status: true,
  isTrial: true,
  trialEndsAt: true,
  startedAt: true,
  expiresAt: true,
  nextPaymentDue: true,
  amountPerPeriod: true,
}

const _validateSubscription: MakeAllFieldsRequired<ValueTypes['AppsCatalogSubscription']> = rawAppsCatalogSubscriptionSelector

/** Установка версии, которая идёт на узле: версия и шаг. */
const rawCatalogAppInstallProgressSelector = {
  version: true,
  phase: true,
  startedAt: true,
}

const _validateProgress: MakeAllFieldsRequired<ValueTypes['CatalogAppInstallProgress']> = rawCatalogAppInstallProgressSelector

/** Последняя неудачная попытка установить версию: версия и причина. */
const rawCatalogAppInstallFailureSelector = {
  version: true,
  reason: true,
  at: true,
}

const _validateFailure: MakeAllFieldsRequired<ValueTypes['CatalogAppInstallFailure']> = rawCatalogAppInstallFailureSelector

/** Приложение каталога на витрине узла: цена, пробный срок, подписка, фронт и переключатель. */
const rawAppsCatalogRemotePackageSelector = {
  packageId: true,
  publisher: true,
  compatibleSubnets: true,
  lastActiveVersion: true,
  installedVersion: true,
  appsOrchestratorOnline: true,
  title: true,
  description: true,
  rubPerMonth: true,
  trialDays: true,
  subscription: rawAppsCatalogSubscriptionSelector,
  installed: true,
  hasDesk: true,
  enabled: true,
  rightsPending: true,
  schemaExcludedReason: true,
  installProgress: rawCatalogAppInstallProgressSelector,
  installFailure: rawCatalogAppInstallFailureSelector,
}

const _validate: MakeAllFieldsRequired<ValueTypes['AppsCatalogRemotePackageDTO']> = rawAppsCatalogRemotePackageSelector
export type appsCatalogRemotePackageModel = ModelTypes['AppsCatalogRemotePackageDTO']
export type appsCatalogSubscriptionModel = ModelTypes['AppsCatalogSubscription']

export const appsCatalogRemotePackageSelector = Selector('AppsCatalogRemotePackageDTO')(rawAppsCatalogRemotePackageSelector)
export { rawAppsCatalogRemotePackageSelector, rawAppsCatalogSubscriptionSelector }
