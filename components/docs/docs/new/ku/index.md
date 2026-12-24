# Кооперативный участок

Кооперативный участок — приложение самоорганизации пайщиков по месту.
Участок объединяет пайщиков одного города или района, имеет председателя
и доверенных лиц. Пайщики учреждают участок сами на собрании, совет
кооператива утверждает решение собрания, и участок появляется в реестре.

Собрание пайщиков объявляет любой пайщик. Участники присоединяются по
заявлению, голосуют бюллетенями по вопросам повестки, председатель собрания
утверждает протокол одной подписью. Собрание об учреждении участка
заканчивается заявлением в совет. Доверенное лицо участка принимает
имущество кооператива по договору о полной материальной ответственности.

Приложение добавляет один рабочий стол. Он открыт каждому пайщику, а
председатель кооператива и председатель участка видят на нём свои действия.

<div class="grid cards blago-cards" markdown>

-   :material-power-plug-outline:{ .lg .middle } &nbsp; **Подключение**

    ---

    Установка приложения председателем из каталога приложений.

    [:octicons-arrow-right-24: Открыть](admin/install.md)

-   :material-account-group-outline:{ .lg .middle } &nbsp; **Учреждение участка**

    ---

    Собрание пайщиков от объявления до решения совета: участие,
    голосование, протокол, заявление в совет.

    [:octicons-arrow-right-24: Открыть](member/meetings.md)

-   :material-shield-account-outline:{ .lg .middle } &nbsp; **Доверенные лица**

    ---

    Заявка пайщика с договором и доверенностью, одобрение председателем участка.

    [:octicons-arrow-right-24: Открыть](member/trusted.md)

</div>

## Разработчикам

Кооперативный участок — приложение каталога `@voskhod/ku`. Его GraphQL-операции имеют префикс `ku*` (7 запросов и 21 мутация) и подключаются через общий GraphQL-шлюз узла.

- **Собрания участка:** `kuCreateDecision`, `kuStartDecision`, `kuVoteOnDecision`, `kuCloseDecision`, `kuExecDecision`, `kuCancelDecision`, `kuJoinDecision`, `kuGenerateMeetingProposal`, `kuGenerateMeetingBallot`, `kuGenerateMeetingDecision`.
- **Учреждение участка:** `kuGenerateEstablishmentPetition`, `kuGenerateEstablishmentDecision`.
- **Доверенные лица:** `kuRequestTrusted`, `kuApproveTrusted`, `kuDeclineTrusted`, `kuGenerateTrustedStatement`, `kuGenerateTrustedPowerOfAttorney`, `kuGenerateTrustedLiabilityAgreement`, `kuSignTrusteeAuthority`, `kuSignTrusteeLiability`, `kuGenerateTrusteePowerOfAttorney`, `kuGenerateTrusteeLiabilityAgreement`.
- **Чтение:** `kuBranches`, `kuMyBranch`, `kuDecisions`, `kuDecision`, `kuTrustRequests`, `kuPowersOfAttorney`, `kuTrusteeDocuments`.

Полный перечень — в `schema.graphql` приложения `@voskhod/ku`.
