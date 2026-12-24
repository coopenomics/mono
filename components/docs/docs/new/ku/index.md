## Разработчикам

Кооперативный участок — приложение каталога `@voskhod/ku`. Его GraphQL-операции имеют префикс `ku*` (7 запросов и 21 мутация) и подключаются через общий GraphQL-шлюз узла.

**Собрания участка**

{{ app_operation("ku", "kuCreateDecision") }}

{{ app_operation("ku", "kuStartDecision") }}

{{ app_operation("ku", "kuVoteOnDecision") }}

{{ app_operation("ku", "kuCloseDecision") }}

{{ app_operation("ku", "kuExecDecision") }}

{{ app_operation("ku", "kuCancelDecision") }}

{{ app_operation("ku", "kuJoinDecision") }}

{{ app_operation("ku", "kuGenerateMeetingProposal") }}

{{ app_operation("ku", "kuGenerateMeetingBallot") }}

{{ app_operation("ku", "kuGenerateMeetingDecision") }}

**Учреждение участка**

{{ app_operation("ku", "kuGenerateMeetingDecision") }}

{{ app_operation("ku", "kuGenerateEstablishmentPetition") }}

**Доверенные лица**

{{ app_operation("ku", "kuRequestTrusted") }}

{{ app_operation("ku", "kuApproveTrusted") }}

{{ app_operation("ku", "kuDeclineTrusted") }}

{{ app_operation("ku", "kuGenerateTrustedStatement") }}

{{ app_operation("ku", "kuGenerateTrustedPowerOfAttorney") }}

{{ app_operation("ku", "kuGenerateTrustedLiabilityAgreement") }}

{{ app_operation("ku", "kuSignTrusteeAuthority") }}

{{ app_operation("ku", "kuSignTrusteeLiability") }}

{{ app_operation("ku", "kuGenerateTrusteePowerOfAttorney") }}

{{ app_operation("ku", "kuGenerateTrusteeLiabilityAgreement") }}

**Чтение**

{{ app_operation("ku", "kuBranches") }}

{{ app_operation("ku", "kuMyBranch") }}

{{ app_operation("ku", "kuDecisions") }}

{{ app_operation("ku", "kuDecision") }}

{{ app_operation("ku", "kuTrustRequests") }}

{{ app_operation("ku", "kuPowersOfAttorney") }}

{{ app_operation("ku", "kuTrusteeDocuments") }}

Полный перечень — в `schema.graphql` приложения `@voskhod/ku`.
