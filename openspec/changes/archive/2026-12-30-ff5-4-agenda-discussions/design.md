# Design: Обсуждения вопросов повестки стола совета (`FF5-4`)

## 1. Архитектурный обзор

Обсуждения вопросов повестки относятся к внутреннему рабочему процессу совета и не требуют фиксации в блокчейне (по аналогии с `decision_decline_reasons`). Вся бизнес-логика и хранение размещаются в ядре контроллера (`application/agenda` + `domain/agenda` + `infrastructure/database/kysely`), пакетные уведомления проходят через существующий Центр уведомлений (`@coopenomics/notifications` + `NotificationService`), а живые обновления — через `ChainChangesService` (`CORE_LOCAL_TABLES`).

```mermaid
flowchart LR
  UI["Desktop: QuestionCard / QuestionDiscussion"] -->|GraphQL| Resolver["AgendaDiscussionResolver"]
  Resolver --> Service["AgendaDiscussionService"]
  Service --> Repo["AgendaCommentKyselyRepository (PG)"]
  Service -->|publishLocal| Feed["ChainChangesService"]
  Feed -->|WebSocket chainChanges| UI
  Worker["AgendaDiscussionDigestService (@Interval)"] -->|claim unnotified| Repo
  Worker -->|notify| Notif["NOTIFICATION_PORT (Outbox -> Email/In-App/Push)"]
```

## 2. Модель данных (PostgreSQL + Kysely)

Создаётся миграция в `components/controller/src/infrastructure/database/migrations/` (с последующим `pnpm -F @coopenomics/controller schema:check` и `schema:types`):

### Таблица `agenda_comments`

| Колонка | Тип | Описание |
|---|---|---|
| `id` | `BIGSERIAL PRIMARY KEY` | Идентификатор сообщения |
| `coopname` | `VARCHAR(13) NOT NULL` | Имя аккаунта кооператива |
| `decision_id` | `BIGINT NOT NULL` | Номер вопроса в таблице `soviet::decisions` |
| `author_username` | `VARCHAR(13) NOT NULL` | Имя аккаунта автора (члена совета) |
| `body` | `TEXT NOT NULL` | Текст сообщения (1..4000 символов после `trim`) |
| `mentions` | `JSONB NOT NULL DEFAULT '[]'::jsonb` | Массив уникальных `username` упомянутых членов совета |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Время создания |
| `edited_at` | `TIMESTAMPTZ` | Время последнего редактирования |
| `deleted_at` | `TIMESTAMPTZ` | Время мягкого удаления |
| `notified_at` | `TIMESTAMPTZ` | Время включения в пакетное уведомление (`NULL` — ожидает отправки) |

Индексы:
- `idx_agenda_comments_decision` на `(coopname, decision_id, created_at ASC, id ASC) WHERE deleted_at IS NULL` — быстрая выборка ленты и подсчёт `comments_count`.
- `idx_agenda_comments_unnotified` частичный индекс на `(coopname, decision_id, created_at ASC) WHERE notified_at IS NULL AND deleted_at IS NULL` — мгновенная выборка для воркера дайджеста без сканирования истории.

### Таблица `agenda_comment_reads`

| Колонка | Тип | Описание |
|---|---|---|
| `coopname` | `VARCHAR(13) NOT NULL` | Имя аккаунта кооператива |
| `decision_id` | `BIGINT NOT NULL` | Номер вопроса |
| `username` | `VARCHAR(13) NOT NULL` | Имя аккаунта члена совета |
| `last_read_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Время последнего прочтения обсуждения |

Первичный ключ: `PRIMARY KEY (coopname, decision_id, username)`.

### Агрегирующий подсчёт счётчиков (без N+1)

В `AgendaCommentKyselyRepository.getCountsByDecisionIds(coopname, decisionIds, viewerUsername)`:
- Выполняется один SQL-запрос с `WHERE c.coopname = $1 AND c.decision_id = ANY($2) AND c.deleted_at IS NULL`, `LEFT JOIN agenda_comment_reads r ON r.coopname = c.coopname AND r.decision_id = c.decision_id AND r.username = $3`, `GROUP BY c.decision_id`:
  - `comments_count = COUNT(*)`
  - `unread_comments_count = COUNT(*) FILTER (WHERE c.author_username <> $3 AND (r.last_read_at IS NULL OR c.created_at > r.last_read_at))`
- `AgendaService.getAgenda(username)` и `getAgendaItem(decisionId, username)` вызывают этот метод одним обращением и передают числа в `AgendaWithDocumentsDTO`.

## 3. GraphQL API и права доступа

### Права (`components/controller/src/application/rights/core-rights.ts`)
- В `coreRightsTable.council` расширяем `Agenda: ['read', 'comment']`.
- Все запросы чтения (`getAgendaComments`, `getCouncilMembers`) защищены `@RequireRight('Agenda', 'read')`.
- Все мутации (`createAgendaComment`, `updateAgendaComment`, `deleteAgendaComment`, `markAgendaDiscussionRead`) защищены `@RequireRight('Agenda', 'comment')`.

### DTO и операции (`components/controller/src/application/agenda/`)
- В `AgendaWithDocumentsDTO` добавляются поля:
  - `comments_count: Int` (по умолчанию `0`) — «Количество сообщений в обсуждении вопроса».
  - `unread_comments_count: Int` (по умолчанию `0`) — «Количество непрочитанных сообщений в обсуждении вопроса».
- `AgendaCommentDTO`:
  - `id: String` (строковое представление `BIGINT` без потери точности)
  - `decision_id: Int`
  - `author_username: String`
  - `author_name: String` (резолвится через кэш `AccountDataPort` / сертификаты)
  - `author_role: String` (`chairman` | `member`, для спокойной пометки «Председатель»)
  - `body: String`
  - `mentions: [String!]`
  - `created_at: Date`
  - `edited_at: Date?`
- `CouncilMemberDTO`:
  - `username: String`
  - `display_name: String`
  - `role: String`
- Операции в `AgendaDiscussionResolver`:
  - `Query getAgendaComments(decision_id: Int!, options?: PaginationInputDTO): PaginatedAgendaComments` (канон `createPaginationResult` + `PaginationInputDTO`).
  - `Query getCouncilMembers: [CouncilMemberDTO!]!`
  - `Mutation createAgendaComment(data: CreateAgendaCommentInput!): AgendaCommentDTO!`
  - `Mutation updateAgendaComment(data: UpdateAgendaCommentInput!): AgendaCommentDTO!`
  - `Mutation deleteAgendaComment(data: DeleteAgendaCommentInput!): Boolean!`
  - `Mutation markAgendaDiscussionRead(decision_id: Int!): Boolean!`

Все `@Field({ description })` пишутся пользовательским языком без упоминаний задач, историй и внутренних терминов.

## 4. Парсинг и валидация `@упоминаний`

- Выносится чистая утилита `extractMentionsFromBody(body: string, explicitMentions?: string[], councilUsernames: Set<string>, authorUsername: string): string[]`.
- Регулярное выражение извлекает токены `@([a-z1-5.]{1,13})` (формат имён аккаунтов Antelope/EOSIO), объединяет с `explicitMentions`, оставляет только входящие в `councilUsernames` и отличные от `authorUsername`, дедуплицирует.
- На фронтенде аналогичный helper разбивает текст сообщения на сегменты `{ type: 'text' | 'mention', value, username?, displayName? }` для безопасного рендеринга без `v-html` (защита от XSS!).

## 5. Пакетные уведомления (`AgendaDiscussionDigestService`)

### Конфигурация (`components/controller/src/config/config.ts`)
- Переменная `AGENDA_DISCUSSION_NOTIFY_INTERVAL_MS` (число, по умолчанию `600000` — 10 минут; в `.env-example` контроллера добавляется документированная строка).

### Workflow в `@coopenomics/notifications`
- Новый workflow `components/notifications/src/workflows/agenda-discussion-digest/index.ts`:
  - `id = 'obsuzhdenie-voprosa-povestki-soveta'`
  - `i18nKey = 'agendaDiscussionDigest'`
  - `tags = ['member']`
  - Каналы: `email`, `in-app`, `push` (шаблоны в `components/notifications/src/i18n/ru.json`).
  - Payload (Zod):
    - `coopname: string`
    - `coopShortName: string`
    - `decision_id: string`
    - `questionTitle: string`
    - `messagesCount: number`
    - `authorsSummary: string`
    - `hasMention: boolean`
    - `previewText: string` (до 200 символов)
    - `discussionUrl: string` (`${frontend_url}/${coopname}/soviet/agenda/${decision_id}#discussion`)
    - `batchKey: string` (например `${minId}-${maxId}`, гарантирует уникальность `idempotencyKey` между разными окнами)

### Логика воркера (`@Interval`)
1. Каждые `AGENDA_DISCUSSION_NOTIFY_INTERVAL_MS` мс воркер вызывает `flushPendingDigests()` (с локальным флагом `isRunning` для предотвращения наложения тиков).
2. В `AgendaCommentKyselyRepository.claimUnnotifiedComments(coopname)` атомарно выполняет `UPDATE agenda_comments SET notified_at = now() WHERE coopname = $1 AND notified_at IS NULL AND deleted_at IS NULL RETURNING *`.
3. Если захваченных строк нет — завершение.
4. Группирует строки по `decision_id`.
5. Загружает список членов совета (как в `AgendaNotificationService`: `chairman` + `member` с `subscriber_id`) и отметки прочтения `agenda_comment_reads` по затронутым `decision_id` одним запросом.
6. Для каждого `decision_id` и каждого члена совета `member`:
   - Фильтрует сообщения группы: `author_username !== member.username` и `(lastReadAt == null || created_at > lastReadAt)`.
   - Если после фильтрации пусто — пропуск (получатель сам автор или уже прочитал).
   - Определяет `hasMention = unreadForMember.some((c) => c.mentions.includes(member.username))`.
   - Выбирает `previewText`: текст последнего сообщения с упоминанием `member.username` (если `hasMention`), иначе текст последнего сообщения группы, обрезанный до 200 символов.
   - Собирает список уникальных авторов `authorsSummary` (до 3 имён + «и др.»).
   - Получает заголовок вопроса (краткий заголовок решения или `Вопрос №${decision_id}`).
   - Вызывает `notificationPort.notify({ coopname, workflowId: Workflows.AgendaDiscussionDigest.id, to, payload })`.
7. Ошибки доставки одному получателю логируются и не прерывают рассылку остальным.

## 6. Живые обновления (`ChainChangesService` + `useLiveReload`)

- В `CORE_LOCAL_TABLES` (`chain-changes.service.ts`) добавляются:
  - `{ code: 'core', table: 'agenda_comments', staff_only: true }`
  - `{ code: 'core', table: 'agenda_comment_reads', owner_field: 'username' }`
- В `AgendaDiscussionService` после создания/обновления/удаления вызывается `chainChanges?.publishLocal('agenda_comments', String(decisionId))`; после отметки прочтения — `chainChanges?.publishLocal('agenda_comment_reads', String(decisionId), { username })`.
- На фронтенде:
  - `useAgendaBoard` добавляет `liveCoreTable('agenda_comments')` и `liveCoreTable('agenda_comment_reads')` в список наблюдаемых таблиц `useLiveReload` и в `extractDecisionIdsFromSignals` распознаёт их `primary_key` как `decision_id` для точечного `agendaStore.refreshItem(decisionId)` (без перезагрузки всей повестки!).
  - Компонент `QuestionDiscussion` подписывается на `liveCoreTable('agenda_comments')` для своего `decisionId`: при приходе сигнала дозагружает сообщения и, если компонент видим, вызывает `markAgendaDiscussionRead`.

## 7. Дизайн интерфейса (канон MONO Platform v2)

Все компоненты пишутся на `<template lang="pug">` + `<script setup lang="ts">`, строго с токенами `--p-*` и обёртками `@coopenomics/ui-kit`.

### Карточка вопроса (`QuestionCard.vue`)
- В `.question-card__actions` слева от кнопки «Подробнее» добавляется кнопка обсуждения:
  - `BaseButton(variant='ghost', size='sm', @click='openDiscussion')`
  - Иконка `q-icon(name='chat_bubble_outline', size='16px')`
  - Если `agenda.unread_comments_count > 0`: `BaseCounter(:value='agenda.unread_comments_count', variant='accent')` + тултип «Новые сообщения: N (всего M)».
  - Иначе если `agenda.comments_count > 0`: `BaseCounter(:value='agenda.comments_count', variant='neutral')` + тултип «Сообщений в обсуждении: M».
  - Иначе: подпись «Обсудить» (или компактная иконка на узком экране).
- В `DetailsDrawer`:
  - Единый поток без переключения разделов: сверху `QuestionDetails` (заголовок, заявитель, доп. сведения, свёрнутые документы), ниже через волосяной разделитель — блок обсуждения (`QuestionDiscussion`).
  - `openDetails()` открывает дроуэр сверху; `openDiscussion()` открывает дроуэр, плавно прокручивает к блоку обсуждения и переводит фокус в поле ввода.

### Компонент `QuestionDiscussion` (`widgets/Questions/ui/QuestionDiscussion/`)
- Располагается в `widgets/Questions/ui/QuestionDiscussion/` (переиспользуется и в `DetailsDrawer`, и в `AgendaQuestionPage`).
- Состав:
  1. Состояние загрузки: скелетон до первой загрузки (`useFirstLoad`).
  2. Пустое состояние: спокойная однострочная подсказка «Пока нет сообщений. Напишите первым или упомяните члена совета через @».
  3. Лента сообщений:
     - Кнопка «Показать ранние сообщения», если есть предыдущие страницы.
     - Элемент сообщения: `Avatar(size='sm', :name='comment.author_name')`, строка заголовка (ФИО, тихая мета-подпись «· Председатель» при `author_role === 'chairman'`, время + пометка «изм.»), тело сообщения с безопасным рендерингом сегментов и ограничением ширины чтения `max-width: 72ch` (упоминания в мягкой плашке `background: var(--p-primary-soft); color: var(--p-primary); border-radius: var(--p-r-xs)`), приглушённая кнопка действий (`more_vert` + `q-menu`: «Редактировать», «Удалить») только для автора.
     - Подтверждение удаления через `useConfirm`.
  4. Форма отправки внизу:
     - `BaseInput(type='textarea', autogrow, hide-bottom-space, :rows='2', placeholder='Напишите сообщение…')`.
     - Поповер списка членов совета при вводе `@` или клике по кнопке `@ Упомянуть члена совета` (выбор вставляет в редактор `@ФИО`, при отправке кодируется в `@username`, при редактировании декодируется обратно в `@ФИО`).
     - Кнопка «Отправить» (`BaseButton(variant='secondary', size='sm', :loading='sending')`) — вторичное действие, чтобы не спорить с единственной главной кнопкой «Утвердить» — с подсказкой `Enter — отправить · Shift+Enter — перенос` рядом с кнопкой (`Enter` отправляет сообщение, `Shift+Enter` переносит строку).
     - При редактировании сообщения — inline-редактор в элементе сообщения с кнопками «Сохранить» (`secondary`) / «Отмена» (`ghost`).
  5. Адаптив (`≤600px`): действия и форма аккуратно складываются без горизонтального переполнения.

### Отдельная страница вопроса (`AgendaQuestionPage.vue`)
- Полноширинная двухколоночная композиция (`grid-template-columns: minmax(0, 1fr) 312px`, на `≤960px` — одна колонка):
  - Слева одна `BaseCard`: `BackLink` («К повестке совета»), главный заголовок вопроса (`h1`), блок доп. сведений, `ComplexDocument(..., collapsible)` и ниже через волосяной разделитель — секция `#discussion` с заголовком, `BaseCounter` и `QuestionDiscussion`.
  - Справа закреплённая (`position: sticky`) `BaseCard` «Решение совета»: один `BaseBadge` статуса (`На голосовании` / `Принято` / `Отклонено`), `VotingButtons`, единственная главная кнопка `ChairmanDecisionButton(block)` и компактная сводка фактов `DataRow(align='spread')` (`Номер` с копированием, `Заявитель`, `Срок`, `Сообщений`).
- При монтировании, если `route.hash === '#discussion'`, выполняется `scrollIntoView({ behavior: 'smooth' })`.
