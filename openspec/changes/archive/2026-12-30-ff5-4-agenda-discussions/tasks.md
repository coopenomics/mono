# Tasks: Обсуждения вопросов повестки стола совета (`FF5-4`)

## 1. База данных и доменный слой контроллера

- [x] 1.1 Создать SQL-миграцию `agenda-comments` в `components/controller/src/infrastructure/database/migrations/` (таблицы `agenda_comments`, `agenda_comment_reads` и индексы), зарегистрировать в `migrations/index.ts`.
- [x] 1.2 Проверить схему и перегенерировать типы Kysely (`pnpm -F @coopenomics/controller schema:check` и `schema:types`).
- [x] 1.3 Описать доменные интерфейсы и порт репозитория `AgendaCommentRepository` в `components/controller/src/domain/agenda/`.
- [x] 1.4 Реализовать `AgendaCommentKyselyRepository` в `components/controller/src/infrastructure/database/kysely/repositories/agenda-comment.kysely-repository.ts` (CRUD, батч-подсчёт `comments_count`/`unread_comments_count`, upsert `markRead`, атомарный `claimUnnotifiedComments`).
- [x] 1.5 Реализовать чистую утилиту парсинга и валидации упоминаний `extractMentionsFromBody`.

## 2. Права, GraphQL API и живые обновления контроллера

- [x] 2.1 Добавить право `Agenda:comment` для роли `council` в `components/controller/src/application/rights/core-rights.ts`.
- [x] 2.2 Зарегистрировать локальные таблицы `agenda_comments` (`staff_only: true`) и `agenda_comment_reads` (`owner_field: 'username'`) в `CORE_LOCAL_TABLES` в `components/controller/src/infrastructure/blockchain/chain-changes.service.ts`.
- [x] 2.3 Расширить `AgendaWithDocumentsDTO`, `AgendaService` и `AgendaResolver` (`@CurrentUser()`) для возврата `comments_count` и `unread_comments_count` одним батч-запросом.
- [x] 2.4 Реализовать `AgendaDiscussionService`, DTO (`AgendaCommentDTO`, `CouncilMemberDTO`, input DTO) и `AgendaDiscussionResolver` (`getAgendaComments`, `getCouncilMembers`, `createAgendaComment`, `updateAgendaComment`, `deleteAgendaComment`, `markAgendaDiscussionRead`) с публикацией `publishLocal`.
- [x] 2.5 Подключить провайдеры в `AgendaModule` (без `forwardRef` — проверить `node scripts/analyze-cycles.mjs`).

## 3. Пакетные уведомления членам совета

- [x] 3.1 Добавить переменную `AGENDA_DISCUSSION_NOTIFY_INTERVAL_MS` (по умолчанию `600000`) в `components/controller/src/config/config.ts` и `components/controller/.env-example`.
- [x] 3.2 Создать workflow `agenda-discussion-digest` в `components/notifications/src/workflows/agenda-discussion-digest/index.ts`, зарегистрировать в `workflows/index.ts`, добавить шаблоны email/in-app/push в `components/notifications/src/i18n/ru.json` и собрать пакет `@coopenomics/notifications`.
- [x] 3.3 Реализовать `AgendaDiscussionDigestService` (`@Interval`) в `components/controller/src/application/agenda/services/` с группировкой по `decision_id`, исключением автора и прочитавших, выделением `hasMention` и ссылкой `/:coopname/soviet/agenda/:id#discussion`.

## 4. Обновление GraphQL-схемы и `@coopenomics/sdk`

- [x] 4.1 Выполнить `pnpm run generate-schema` и `pnpm run generate-client` в `components/controller/`.
- [x] 4.2 Добавить селекторы, запросы (`getAgendaComments`, `getCouncilMembers`) и мутации (`createAgendaComment`, `updateAgendaComment`, `deleteAgendaComment`, `markAgendaDiscussionRead`) в `components/sdk/src/` и обновить селектор `agenda` (`comments_count`, `unread_comments_count`).
- [x] 4.3 Собрать `@coopenomics/sdk` (`pnpm --filter @coopenomics/sdk run build`).

## 5. Интерфейс стола совета (`components/desktop/`)

- [x] 5.1 Добавить API-функции и composable/утилиты обсуждения в `components/desktop/src/entities/Agenda/` (строго через `@coopenomics/sdk`, без сырых GraphQL-строк).
- [x] 5.2 Добавить утилиту безопасного разбора сегментов текста с `@упоминаниями` (без `v-html`).
- [x] 5.3 Обновить `useAgendaBoard` (`processes/process-decisions/agenda-board.ts`) для подписки на `core::agenda_comments` и `core::agenda_comment_reads` с точечным обновлением карточки.
- [x] 5.4 Добавить кнопку/бейдж обсуждения с `BaseCounter` на `QuestionCard.vue` и вкладки «Вопрос» / «Обсуждение» в `DetailsDrawer`.
- [x] 5.5 Реализовать компонент `QuestionDiscussion` (`widgets/Questions/ui/QuestionDiscussion/`) с лентой сообщений, автодополнением `@упоминаний`, редактированием, удалением, подтверждением удаления, `useLiveReload` и мобильной адаптацией.
- [x] 5.6 Встроить `QuestionDiscussion` в `AgendaQuestionPage.vue` с якорем `#discussion` и плавной прокруткой при переходе из уведомления.
- [x] 5.7 Добавить ключи локализации (`ru`) и выполнить генерацию ключей i18n, проверить `node scripts/check-ui-canon.mjs`.

## 6. Тесты и реестр тестов

- [x] 6.1 Написать модульные тесты бэкенда: парсинг упоминаний, права и CRUD комментариев, батч-подсчёт счётчиков, воркер пакетных уведомлений (группировка, подавление для автора и прочитавших, `hasMention`, идемпотентность).
- [x] 6.2 Написать модульные тесты фронта: разбор сегментов упоминаний, точечное обновление `useAgendaBoard` по сигналам `agenda_comments` и `agenda_comment_reads`.
- [x] 6.3 Обновить `test-registry/soviet.agenda.yaml` новыми кейсами обсуждений и пакетных уведомлений.
- [x] 6.4 Проверить изменения на стенде `mono-ai-4` визуально (светлая/тёмная тема, десктоп и мобильная ширина) и открыть PR в Gitea на ветку `dev`.
