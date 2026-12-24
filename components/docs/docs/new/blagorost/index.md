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

Благорост — приложение каталога `@voskhod/capital`; его GraphQL-операции имеют префикс `capital*`, объявлены в схеме приложения и подключаются через общий GraphQL-шлюз узла. В ядре эти операции не входят в схему ядра, поэтому ссылки на `/graphql` для них не строятся; полный перечень — в `schema.graphql` приложения.

- **Участники и допуск:** `capitalRegisterContributor`, `capitalContributor`, `capitalContributors`, `capitalCandidates`, `capitalMakeClearance`, `capitalCompleteCapitalRegistration`.
- **Проекты и компоненты:** `capitalProjects`, `capitalProject`, `capitalCreateProject`, `capitalEditProject`, `capitalCreateComponentMetric`, `capitalUpdateComponentMetric`, `capitalSetMaster`, `capitalSetPlan`, `capitalCreateCycle`, `capitalCloseProject`.
- **Задачи и учёт времени:** `capitalIssues`, `capitalCreateIssue`, `capitalUpdateIssue`, `capitalTimeEntries`, `capitalTimeEntriesByIssues`, `capitalTimeStats`, `capitalAddWorklog`, `capitalStartTimer`, `capitalStopTimer`, `capitalPauseTimer`, `capitalResumeTimer`.
- **Коммиты и результат:** `capitalCommits`, `capitalCreateCommit`, `capitalApproveCommit`, `capitalDeclineCommit`, `capitalStartVoting`, `capitalSubmitVote`, `capitalCompleteVoting`, `capitalCalculateVotes`, `capitalPushResult`, `capitalResults`.
- **Кошельки и программы:** `capitalState`, `capitalContributions`, `capitalCreateProgramInvest`, `capitalCreateProjectInvest`, `capitalFundProgram`, `capitalRefreshProgram`, `capitalGenerateCapitalizationAgreement`, `capitalGenerateGenerationContract`, `capitalGenerateResultContributionStatement`.

Фронтенд использует `@coopenomics/sdk` (клиент и типы) и `@coopenomics/ui-kit`; подпись документов — `Classes.Document`, константы статусов — `Zeus.*`.
