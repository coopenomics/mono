import { CoreBaseline1790197276751 } from './1790197276751-baseline';
import { PaymentsQuantityNumeric1790316882052 } from './1790316882052-payments-quantity-numeric';
import { RoleAssignments1791538523720 } from './1791538523720-role-assignments';
import { ProviderChartersBillingLog1792054007375 } from './1792054007375-provider-charters-billing-log';
import { CashierRoleToCashierDesk1792132849961 } from './1792132849961-cashier-role-to-cashier-desk';
import type { SchemaMigrationClass } from '@coopenomics/extension-kit';
import { CoreUserAvatarExitAnnulment1790236885855 } from './1790236885855-user-avatar-exit-annulment';
import { CoreSettingsOnboardingCompleted1792411435309 } from './1792411435309-settings-onboarding-completed';
import { CoreFactoryStorage1793204380830 } from './1793204380830-factory-storage';
import { CorePayoutRequests1793781600000 } from './1793781600000-payout-requests';
import { CoreDepositPaymentExpiry1793869546649 } from './1793869546649-deposit-payment-expiry';
import { CoreBankSafePaymentPurpose1793946153183 } from './1793946153183-bank-safe-payment-purpose';
import { CoreSignedDocumentParticipants1794926742339 } from './1794926742339-signed-document-participants';
import { CoreSignedDocumentJournal1794992888820 } from './1794992888820-signed-document-journal';
import { CoreSettingsCoopLogo1795200000000 } from './1795200000000-settings-coop-logo';
import { CoreExtensionsSoftUninstall1795501306341 } from './1795501306341-extensions-soft-uninstall';
import { CoreMeetPreReplacedBy1795536951950 } from './1795536951950-meet-pre-replaced-by';
import { CoreDecisionDeclineReasons1795596709426 } from './1795596709426-decision-decline-reasons';
import { CoreBillingPaymentLogCreatedAt1795893595065 } from './1795893595065-billing-payment-log-created-at';
import { CoreAppsBusOutbox1796053525145 } from './1796053525145-apps-bus-outbox';
import { CorePowersOfAttorneyRegistry1796281216691 } from './1796281216691-powers-of-attorney-registry';
import { CoreDropRemovedExtensionTables1796558150049 } from './1796558150049-drop-removed-extension-tables';
import { CoreSignedDocumentPackageSignedAt1796645462772 } from './1796645462772-signed-document-package-signed-at';
import { CoreAddSignedDocumentsSearchVector1798019756985 } from './1798019756985-add-signed-documents-search-vector';
import { CoreBillingBalanceAlerts1798196570002 } from './1798196570002-billing-balance-alerts';
import { CoreBlockchainActionsJsonbIndexes1798300000000 } from './1798300000000-blockchain-actions-jsonb-indexes';
import { CorePermissionHistory1798476464007 } from './1798476464007-permission-history';
import { CoreAgendaComments1798561400851 } from './1798561400851-agenda-comments';
import { CoreBlockchainActionsTransactionIdIndex1798600000000 } from './1798600000000-blockchain-actions-transaction-id-index';
import { CoreRoleAssignmentsScope1798610000000 } from './1798610000000-role-assignments-scope';
import { CoreCreateIntercoopTables1798700000000 } from './1798700000000-create-intercoop-tables';
import { CoreDataExportJobs1798620000000 } from './1798620000000-data-export-jobs';
import { CorePaymentsConfirmation1798630000000 } from './1798630000000-payments-confirmation';

/**
 * Миграции таблиц ядра — в порядке появления (метка времени в имени класса).
 *
 * Список явный, а не глоб по каталогу: в собранном `dist` рядом с `.js` лежат
 * `.d.ts`, и глоб `*.{ts,js}` подхватил бы объявления типов. Новую миграцию
 * `pnpm schema:generate` дописывает сюда сама.
 *
 * Миграции таблиц расширений объявляются в их записях реестра
 * (`databaseMigrations`) и идут той же лентой.
 */
export const coreDatabaseMigrations: ReadonlyArray<SchemaMigrationClass> = [CoreBaseline1790197276751,
  CoreUserAvatarExitAnnulment1790236885855,
  PaymentsQuantityNumeric1790316882052,
  RoleAssignments1791538523720,
  ProviderChartersBillingLog1792054007375,
  CashierRoleToCashierDesk1792132849961,
  CoreSettingsOnboardingCompleted1792411435309, CoreFactoryStorage1793204380830,
  CorePayoutRequests1793781600000,
  CoreDepositPaymentExpiry1793869546649,
  CoreBankSafePaymentPurpose1793946153183, CoreSignedDocumentParticipants1794926742339,
  CoreSignedDocumentJournal1794992888820, CoreSettingsCoopLogo1795200000000, CoreExtensionsSoftUninstall1795501306341,
  CoreMeetPreReplacedBy1795536951950, CoreDecisionDeclineReasons1795596709426,
  CoreBillingPaymentLogCreatedAt1795893595065, CoreAppsBusOutbox1796053525145,
  CorePowersOfAttorneyRegistry1796281216691, CoreDropRemovedExtensionTables1796558150049,
  CoreSignedDocumentPackageSignedAt1796645462772, CoreAddSignedDocumentsSearchVector1798019756985, CoreBillingBalanceAlerts1798196570002,
  CoreBlockchainActionsJsonbIndexes1798300000000, CorePermissionHistory1798476464007, CoreAgendaComments1798561400851,
  CoreBlockchainActionsTransactionIdIndex1798600000000, CoreRoleAssignmentsScope1798610000000, CoreDataExportJobs1798620000000,
  CorePaymentsConfirmation1798630000000, CoreCreateIntercoopTables1798700000000];
