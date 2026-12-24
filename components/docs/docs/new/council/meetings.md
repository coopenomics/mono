---
tags:
  - Член совета
  - Председатель
  - Разработчик
---

# Реестр собраний

Реестр собраний ведёт общие собрания пайщиков: предстоящие и проведённые. У нового кооператива реестр пуст. Кнопка «Созвать собрание» в шапке начинает созыв.

![Реестр собраний](/assets/new/council/meetings/01-registry.png)

![Созыв общего собрания](/assets/new/council/meetings/02-create.png)

Созыв идёт в два шага. Первый шаг задаёт параметры собрания: тип, председатель и секретарь собрания, даты открытия и закрытия, сведения для пайщиков. Открытие назначается самое раннее через пятнадцать дней. Второй шаг собирает повестку: вопросы и проекты решений по ним. Документ повестки направляется в совет на решение. После решения собрание запланировано, пайщики получают уведомление с повесткой на подпись. Ход собрания и голосование описаны в разделе [«Общие собрания»](../meet/index.md).

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Queries.Meet.GetMeet", "Одно собрание") }}

{{ sdk_operation("Queries.Meet.GetMeets", "Список собраний") }}

{{ sdk_operation("Queries.Agenda.GetAgenda", "Повестка (для контекста собрания)") }}

{{ sdk_operation("Mutations.Meet.CreateAnnualGeneralMeet", "ОСП: создать собрание") }}

{{ sdk_operation("Mutations.Meet.GenerateAnnualGeneralMeetNotificationDocument", "ОСП: уведомление (генерация документа)") }}

{{ sdk_operation("Mutations.Meet.GenerateAnnualGeneralMeetAgendaDocument", "ОСП: повестка (генерация документа)") }}

{{ sdk_operation("Mutations.Meet.GenerateAnnualGeneralMeetDecisionDocument", "ОСП: решение (генерация документа)") }}

{{ sdk_operation("Mutations.Meet.GenerateBallotForAnnualGeneralMeetDocument", "ОСП: бюллетень (генерация документа)") }}

{{ sdk_operation("Mutations.Meet.GenerateSovietDecisionOnAnnualMeetDocument", "ОСП: решение совета по итогам (генерация документа)") }}

{{ sdk_operation("Mutations.Meet.NotifyOnAnnualGeneralMeet", "ОСП: уведомить") }}

{{ sdk_operation("Mutations.Meet.VoteOnAnnualGeneralMeet", "ОСП: голосование") }}

{{ sdk_operation("Mutations.Meet.SignByPresiderOnAnnualGeneralMeet", "ОСП: подпись председателя") }}

{{ sdk_operation("Mutations.Meet.SignBySecretaryOnAnnualGeneralMeet", "ОСП: подпись секретаря") }}

{{ sdk_operation("Mutations.Meet.RestartAnnualGeneralMeet", "ОСП: перезапуск") }}

{{ dev_blockchain_note() }}
