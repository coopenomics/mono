# Благорост

Благорост — приложение совместного создания результатов интеллектуальной
деятельности. Участники объединяются в проекты, проекты делятся на
компоненты, у каждого компонента есть мастер, план работ и задачи. Вклад
участника учитывается временем и подтверждается голосованием, а результат
распределяется долями.

Начните с [адаптации](adaptation.md): это первый вход участника в
приложение. Дальше разделы идут по ходу работы: профиль и кошельки,
мастерская и допуск, задачи и учёт времени, голосование и получение доли.

## Разработчикам

Благорост — приложение каталога `@voskhod/capital`. Рабочий стол использует операции приложения с префиксом `capital*`; основные доменные действия доступны также в пакете `@coopenomics/sdk` (пространство `Mutations.Capital`).

{{ sdk_install() }}

{{ sdk_operation("Mutations.Capital.RegisterContributor", "Зарегистрировать участника") }}

{{ sdk_operation("Mutations.Capital.CreateProject", "Создать проект") }}

{{ sdk_operation("Mutations.Capital.CreateComponentMetric", "Создать показатель компонента") }}

{{ sdk_operation("Mutations.Capital.CreateIssue", "Создать задачу") }}

{{ sdk_operation("Mutations.Capital.AddWorklog", "Внести рабочее время") }}

{{ sdk_operation("Mutations.Capital.CreateCommit", "Создать коммит") }}

{{ sdk_operation("Mutations.Capital.ApproveCommit", "Одобрить коммит") }}

{{ sdk_operation("Mutations.Capital.StartVoting", "Запустить голосование") }}

{{ sdk_operation("Mutations.Capital.SubmitVote", "Подать голос") }}

{{ sdk_operation("Mutations.Capital.CompleteVoting", "Завершить голосование") }}

{{ sdk_operation("Mutations.Capital.PushResult", "Зафиксировать результат") }}

{{ sdk_operation("Mutations.Capital.CreateProgramInvest", "Инвестировать в программу") }}

Полная схема приложения — `capital*` в `schema.graphql` пакета `@voskhod/capital`; запросы чтения — `capitalState`, `capitalProjects`, `capitalProject`, `capitalIssues`, `capitalCommits`, `capitalVotes`, `capitalResults`, `capitalContributions`.
