---
tags:
  - Член совета
  - Председатель
  - Разработчик
---

# Реестр собраний

Реестр собраний ведёт общие собрания пайщиков: предстоящие и проведённые. У нового кооператива реестр пуст. Кнопка «Собрание» с плюсом в шапке начинает созыв.

![Реестр собраний](/assets/new/council/meetings/01-registry.png)

![Созыв общего собрания](/assets/new/council/meetings/02-create.png)

Созыв идёт в три шага. Первый шаг «Параметры собрания» задаёт тип, председателя и секретаря собрания, даты открытия и закрытия, дополнительную информацию для пайщиков. Открытие назначается самое раннее через пятнадцать дней. Второй шаг «Повестка» собирает вопросы и проекты решений по ним. Третий шаг «Проверка и созыв» показывает собранные данные, кнопка «Объявить собрание» составляет документ повестки и направляет его в совет на решение. После решения собрание запланировано, пайщики получают уведомление с повесткой на подпись. Ход собрания и голосование описаны в разделе [«Общие собрания»](../meet/index.md).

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
