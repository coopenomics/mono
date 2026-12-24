---
tags:
  - Председатель
  - Член совета
---

# Принять пайщика

**Принять пайщика** — сценарий совета и председателя: кооператив рассматривает заявление на вступление, подтверждает оплату взносов и принимает решение о приёме. Со стороны пайщика этому предшествует [Вступить в пайщики](join.md): он заполняет заявление, подписывает документы и оплачивает вступительный и минимальный паевой взносы. После решения совета пайщик входит в [Вход в систему](../auth/signin.md), а если забыл пароль или потерял ключ — восстанавливает доступ через [Восстановление доступа](../auth/recover.md).

Когда заявление на вступление подписано и вступительный взнос оплачен, его рассматривает кооператив: бухгалтер/кассир подтверждает поступление платежа, совет голосует по заявке, а председатель утверждает решение. После этого пайщик получает доступ в личный кабинет.

## Подтверждение платежа

Поступления по регистрационным взносам видны в **Столе совета → [Реестр платежей](../council/payments.md)**. Сверьте сумму и реквизиты отправителя с данными заявителя; при подтверждении платежа заявка переходит к совету. При поступлении денег со счёта другого лица платёж отклоняется и возвращается отправителю.

## Решение совета

Заявка появляется в повестке совета — [Повестка совета](../council/agenda.md). Члены совета знакомятся с заявлением и приложенными соглашениями и голосуют «за» или «против»; воздержание — не нажимать ни одну из кнопок. Для принятия решения нужно простое большинство членов совета.

После достаточного числа голосов председатель совета утверждает решение — формируется протокол, подписывается электронной подписью председателя и уходит в блокчейн. Решение исполняется автоматически: пайщик получает уведомление о приёме, его удостоверение и цифровой кошелёк создаются, а вход в систему открывается под его почтой и паролем.

## Добавление пайщика без заявления

Если пайщик уже принят в кооператив по бумажному заявлению, совет добавляет его в **Реестр пайщиков** кнопкой «Добавить»: пайщик получает приглашение на почту, задаёт пароль по ссылке и входит в систему. Подробнее — [Реестр пайщиков](../council/participants.md).

## Что видит пайщик

Новый пайщик проходит шаги мастера вступления на странице [Вступить в пайщики](join.md), а после приёма советом входит через [Вход в систему](../auth/signin.md). Если пароль утерян — [Восстановление доступа](../auth/recover.md).

## Разработчикам

{{ dev_schema_source() }}

### Кандидаты на вступление

{{ get_graphql_doc("query.candidates") }}

В SDK запрос оформлен в `src/queries/registration/getCandidates.ts` (экспорт `getCandidatesQuery`); отдельной записи в TypeDoc под стандартным путём `Queries.*` для этой операции нет.

### Повестка совета

{{ get_sdk_doc("Queries", "Agenda", "GetAgenda") }} | {{ get_graphql_doc("query.getAgenda") }}

{{ get_typedoc_desc("Queries.Agenda.GetAgenda") }}

{{ get_typedoc_input("Queries.Agenda.GetAgenda") }}

Результат:

{{ get_typedoc_definition("Queries.Agenda.GetAgenda", "IOutput") }}

### Документы

{{ get_sdk_doc("Queries", "Documents", "GetDocuments") }} | {{ get_graphql_doc("query.getDocuments") }}

{{ get_typedoc_desc("Queries.Documents.GetDocuments") }}

{{ get_typedoc_input("Queries.Documents.GetDocuments") }}

Результат:

{{ get_typedoc_definition("Queries.Documents.GetDocuments", "IOutput") }}

### Список платежей

{{ get_sdk_doc("Queries", "Gateway", "GetPayments") }} | {{ get_graphql_doc("query.getPayments") }}

{{ get_typedoc_desc("Queries.Gateway.GetPayments") }}

{{ get_typedoc_input("Queries.Gateway.GetPayments") }}

Результат:

{{ get_typedoc_definition("Queries.Gateway.GetPayments", "IOutput") }}

### Изменить статус платежа

{{ get_sdk_doc("Mutations", "Gateway", "SetPaymentStatus") }} | {{ get_graphql_doc("Mutation.setPaymentStatus") }}

{{ get_typedoc_desc("Mutations.Gateway.SetPaymentStatus") }}

{{ get_typedoc_input("Mutations.Gateway.SetPaymentStatus") }}

Результат:

{{ get_typedoc_definition("Mutations.Gateway.SetPaymentStatus", "IOutput") }}

### Утвердить запрос председателем

{{ get_sdk_doc("Mutations", "Chairman", "ConfirmApprove") }} | {{ get_graphql_doc("Mutation.chairmanConfirmApprove") }}

{{ get_typedoc_desc("Mutations.Chairman.ConfirmApprove") }}

{{ get_typedoc_input("Mutations.Chairman.ConfirmApprove") }}

Результат:

{{ get_typedoc_definition("Mutations.Chairman.ConfirmApprove", "IOutput") }}

### Отклонить запрос председателем

{{ get_sdk_doc("Mutations", "Chairman", "DeclineApprove") }} | {{ get_graphql_doc("Mutation.chairmanDeclineApprove") }}

{{ get_typedoc_desc("Mutations.Chairman.DeclineApprove") }}

{{ get_typedoc_input("Mutations.Chairman.DeclineApprove") }}

Результат:

{{ get_typedoc_definition("Mutations.Chairman.DeclineApprove", "IOutput") }}

### Добавить пайщика

{{ get_sdk_doc("Mutations", "Participants", "AddParticipant") }} | {{ get_graphql_doc("Mutation.addParticipant") }}

{{ get_typedoc_desc("Mutations.Participants.AddParticipant") }}

{{ get_typedoc_input("Mutations.Participants.AddParticipant") }}

Результат:

{{ get_typedoc_definition("Mutations.Participants.AddParticipant", "IOutput") }}

### Решение совета по заявлению (документ)

{{ get_sdk_doc("Mutations", "Participants", "GenerateParticipantApplicationDecision") }} | {{ get_graphql_doc("Mutation.generateParticipantApplicationDecision") }}

{{ get_typedoc_desc("Mutations.Participants.GenerateParticipantApplicationDecision") }}

{{ get_typedoc_input("Mutations.Participants.GenerateParticipantApplicationDecision") }}

Результат:

{{ get_typedoc_definition("Mutations.Participants.GenerateParticipantApplicationDecision", "IOutput") }}

{{ dev_blockchain_note() }}

