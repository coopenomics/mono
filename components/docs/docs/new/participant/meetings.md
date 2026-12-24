---
tags:
  - Пайщик
  - Разработчик
---

# Собрания

Собрания показывают пайщику общие собрания кооператива: предстоящие с повесткой и голосованием, проведённые с протоколом.

![Собрания пайщика](/assets/new/participant/meetings/01-page.png)

У нового кооператива собраний нет. Когда совет созывает собрание, пайщик получает уведомление, здесь появляется собрание с датами и повесткой. Участие пайщика в собрании описано в разделе [«Общие собрания»](../meet/index.md).

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Queries.Meet.GetMeet", "Одно собрание") }}

{{ sdk_operation("Queries.Meet.GetMeets", "Список собраний") }}

{{ sdk_operation("Mutations.Meet.VoteOnAnnualGeneralMeet", "ОСП: голосование") }}

{{ sdk_operation("Mutations.Meet.NotifyOnAnnualGeneralMeet", "ОСП: уведомить") }}

{{ sdk_operation("Mutations.Meet.RestartAnnualGeneralMeet", "ОСП: перезапуск") }}

{{ sdk_operation("Mutations.Meet.SignByPresiderOnAnnualGeneralMeet", "ОСП: подпись председателя") }}

{{ sdk_operation("Mutations.Meet.SignBySecretaryOnAnnualGeneralMeet", "ОСП: подпись секретаря") }}

Остальные мутации жизненного цикла ОСП (генерация документов повестки, бюллетеня и т.д.) — см. [Реестр собраний стола совета](../council/meetings.md) (тот же модуль `Mutations.Meet.*`).

{{ dev_blockchain_note() }}
