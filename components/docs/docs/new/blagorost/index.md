## Разработчикам

Благорост — приложение каталога `@voskhod/capital`; его GraphQL-операции имеют префикс `capital*`, объявлены в схеме приложения и подключаются через общий GraphQL-шлюз узла. В ядре эти операции не входят в схему ядра, поэтому ссылки на `/graphql` для них не строятся; полный перечень — в `schema.graphql` приложения.

**Участники и допуск**

{{ app_operation("blagorost", "capitalCompleteRegistration") }}

{{ app_operation("blagorost", "capitalRegisterContributor") }}

{{ app_operation("blagorost", "capitalContributor") }}

{{ app_operation("blagorost", "capitalContributors") }}

{{ app_operation("blagorost", "capitalCandidates") }}

{{ app_operation("blagorost", "capitalMakeClearance") }}

**Проекты и компоненты**

{{ app_operation("blagorost", "capitalProjects") }}

{{ app_operation("blagorost", "capitalProject") }}

{{ app_operation("blagorost", "capitalCreateProject") }}

{{ app_operation("blagorost", "capitalEditProject") }}

{{ app_operation("blagorost", "capitalCreateComponentMetric") }}

{{ app_operation("blagorost", "capitalUpdateComponentMetric") }}

{{ app_operation("blagorost", "capitalSetMaster") }}

{{ app_operation("blagorost", "capitalSetPlan") }}

{{ app_operation("blagorost", "capitalCreateCycle") }}

{{ app_operation("blagorost", "capitalCloseProject") }}

**Задачи и учёт времени**

{{ app_operation("blagorost", "capitalIssues") }}

{{ app_operation("blagorost", "capitalCreateIssue") }}

{{ app_operation("blagorost", "capitalUpdateIssue") }}

{{ app_operation("blagorost", "capitalTimeEntries") }}

{{ app_operation("blagorost", "capitalTimeEntriesByIssues") }}

{{ app_operation("blagorost", "capitalTimeStats") }}

{{ app_operation("blagorost", "capitalAddWorklog") }}

{{ app_operation("blagorost", "capitalStartTimer") }}

{{ app_operation("blagorost", "capitalStopTimer") }}

{{ app_operation("blagorost", "capitalPauseTimer") }}

{{ app_operation("blagorost", "capitalResumeTimer") }}

**Коммиты и результат**

{{ app_operation("blagorost", "capitalCommits") }}

{{ app_operation("blagorost", "capitalCreateCommit") }}

{{ app_operation("blagorost", "capitalApproveCommit") }}

{{ app_operation("blagorost", "capitalDeclineCommit") }}

{{ app_operation("blagorost", "capitalStartVoting") }}

{{ app_operation("blagorost", "capitalSubmitVote") }}

{{ app_operation("blagorost", "capitalCompleteVoting") }}

{{ app_operation("blagorost", "capitalCalculateVotes") }}

{{ app_operation("blagorost", "capitalPushResult") }}

{{ app_operation("blagorost", "capitalResults") }}

**Кошельки и программы**

{{ app_operation("blagorost", "capitalState") }}

{{ app_operation("blagorost", "capitalContributions") }}

{{ app_operation("blagorost", "capitalCreateProgramInvest") }}

{{ app_operation("blagorost", "capitalCreateProjectInvest") }}

{{ app_operation("blagorost", "capitalFundProgram") }}

{{ app_operation("blagorost", "capitalRefreshProgram") }}

{{ app_operation("blagorost", "capitalGenerateCapitalizationAgreement") }}

{{ app_operation("blagorost", "capitalGenerateGenerationContract") }}

{{ app_operation("blagorost", "capitalGenerateResultContributionStatement") }}

Фронтенд использует `@coopenomics/sdk` (клиент и типы) и `@coopenomics/ui-kit`; подпись документов — `Classes.Document`, константы статусов — `Zeus.*`.
