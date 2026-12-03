/**
 * `@coopenomics/extension-kit` — служебный каркас расширения цифрового кооператива.
 *
 * Отвечает на вопрос «чем нужно быть, чтобы считаться расширением»: базовый класс,
 * сущности и репозитории расширения, контракт миграций схемы, контракт записи реестра.
 * Контракты общения с ядром и соседями — в ортогональном пакете `@coopenomics/innercoop`
 * (INV-007: пакеты не зависят друг от друга; расширение и контроллер зависят от обоих).
 *
 * Сервисы жизненного цикла, листинга и применения миграций остаются в контроллере:
 * они знают о конкретных расширениях (реестр, дефолты конфигов, список миграций),
 * то есть являются composition root, а не переиспользуемым каркасом.
 *
 * Каркас синхронизации состояния блокчейна — отдельная точка входа
 * `@coopenomics/extension-kit/sync`, см. комментарий в `src/sync/index.ts`.
 */
export * from './auth';
export * from './base-extension.module';
export * from './payment/payment-provider';
export * from './payment/bank-safe-text';
export * from './file-storage/bucket';
export * from './file-storage/bucket-providers';
export * from './expense/expense-proposal-statement-document.dto';
export * from './expense/expense-plan-schedule';
export * from './document/document-generation-throttle';
export * from './registration/candidate.dto';
export * from './registration/candidate-filter.dto';
export * from './onboarding/onboarding-ttl';
export * from './entities/extension.entity';
export * from './entities/log-extension.entity';
export * from './repositories/extension.repository';
export * from './repositories/log-extension.repository';
export * from './migrations/schema-migration.contract';
export * from './lifecycle/events';
export * from './registry/registry.contract';
export * from './registry/extension-field-description';
export * from './registry/installed-database-migrations';
// Слой базы (Kysely, шлюз таблицы, транзакции) переехал в extension-sdk
// 30.11.2026 (487-42): им пользуются и приложения каталога в контейнерах.
// Расширения ядра импортируют его из extension-kit, как прежде.
export * from '@coopenomics/extension-sdk/database';
// Шифр секретов приложения и вывод его ключа из секрета узла: ядро
// перешифровывает ими секреты снятого расширения для наследника (487-49).
export * from '@coopenomics/extension-sdk/secrets';
export * from './database/schema-migration';
export * from './dto/pagination.dto';
// Типы реестров бухгалтерии и процессов: одни и те же у операций ядра и у
// операций приложения, которое показывает реестры по своей таблице прав.
export * from './registries/ledger2-account.dto';
export * from './registries/ledger2-wallet.dto';
export * from './registries/ledger2-operation.dto';
export * from './registries/ledger2-posting.dto';
export * from './registries/get-ledger2-history-input.dto';
export * from './registries/get-ledger2-postings-input.dto';
export * from './registries/processes-filter.input';
export * from './registries/process-summary.dto';
export * from './registries/process-view.dto';
export * from './registries/process-content';
export * from './dto/require-fields';
export * from './dto/transaction-result-response.dto';
export * from './config/config-policy';
export * from './config/platform-settings';
export * from './config/stand-time';
export * from './config/local-day';
export * from './document';
export * from './graphql-subgraph';
export * from './blockchain/domain-to-blockchain.utils';
export * from './blockchain/chain-text-digest';
export * from './utils';
export * from './errors/http-api-error';
export * from './errors/chain-error';
export * from './errors/domain-error';
