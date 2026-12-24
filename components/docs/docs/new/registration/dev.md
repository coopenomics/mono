---
tags:
  - Разработчик
---

Процедура вступления в пайщики через `@coopenomics/sdk`. Каждый блок ниже раскрывается отдельно и содержит ссылки на SDK и GraphQL, пример вызова и структуру результата.

```mermaid
sequenceDiagram
  participant Client
  participant SDK

  Client->>SDK: Auth.IsEmailRegistered
  Client->>SDK: Auth.RequestEmailVerification
  Client->>SDK: Auth.ConfirmEmailVerification
  Client->>SDK: System.GetRegistrationConfig
  Client->>SDK: Registration.LookupOrganization / LookupEntrepreneur
  Client->>SDK: Registration.SuggestAddress
  Client->>SDK: Accounts.RegisterAccount
  Client->>SDK: Registration.GenerateRegistrationDocuments
  Client->>SDK: Participants.GenerateParticipantApplication
  Client->>SDK: Participants.RegisterParticipant
  Client->>SDK: Participants.CreateInitialPayment
  Client->>SDK: Accounts.GetAccount
```

{{ sdk_install() }}

## 1. Проверка и подтверждение почты

Стол проверяет занятость адреса, запрашивает код подтверждения письмом и подтверждает введённый код.

{{ sdk_operation("Queries.Auth.IsEmailRegistered", "Проверить, свободна ли почта") }}

{{ sdk_operation("Mutations.Auth.RequestEmailVerification", "Отправить код подтверждения на почту") }}

{{ sdk_operation("Mutations.Auth.ConfirmEmailVerification", "Подтвердить почту кодом из письма") }}

## 2. Анкета заявителя

Для организации и ИП реквизиты подсказываются по ИНН, адрес — по подсказкам государственного реестра. Доступность подсказок зависит от страны.

{{ sdk_operation("Queries.Registration.GetOrganizationLookupCountries", "Страны с поиском реквизитов по ИНН") }}

{{ sdk_operation("Queries.Registration.LookupOrganization", "Найти сведения организации по ИНН") }}

{{ sdk_operation("Queries.Registration.LookupEntrepreneur", "Найти сведения индивидуального предпринимателя по ИНН") }}

{{ sdk_operation("Queries.Registration.GetAddressLookupCountries", "Страны с подсказками адреса") }}

{{ sdk_operation("Queries.Registration.SuggestAddress", "Подсказать адрес по тексту") }}

## 3. Программа участия и анкеты расширений

Сервер сообщает список доступных программ и требуемых анкет для выбранного типа аккаунта.

{{ sdk_operation("Queries.System.GetRegistrationConfig", "Получить программы участия и анкеты вступления") }}

## 4. Создание аккаунта и установка пароля

Клиент генерирует имя аккаунта и ключи классом `Classes.Account`, затем создаёт заявителя мутацией `registerAccount`. Пароль устанавливается в контуре CoopID через `@coopenomics/auth` (`migrate`, `rotate: false`).

{{ sdk_class("Classes.Account", "Сгенерировать имя аккаунта и ключи") }}

{{ sdk_operation("Mutations.Accounts.RegisterAccount", "Зарегистрировать аккаунт заявителя") }}

## 5. Документы, заявление и отправка в совет

Сервер формирует пакет документов регистрации с учётом выбранной программы. Документы подписываются на клиенте ключом заявителя, затем формируется заявление со ссылками на подписи и отправляется в совет вместе с соглашениями.

{{ sdk_operation("Mutations.Registration.GenerateRegistrationDocuments", "Сгенерировать пакет документов регистрации") }}

{{ sdk_class("Classes.Document", "Подписать документ ключом пайщика") }}

{{ sdk_class("Classes.Canvas", "Собственноручная подпись на холсте") }}

{{ sdk_operation("Mutations.Participants.GenerateParticipantApplication", "Сформировать заявление на вступление") }}

{{ sdk_operation("Mutations.Participants.RegisterParticipant", "Отправить заявление и подписанные документы в совет") }}

## 6. Регистрационный платёж

Стол выставляет счёт на вступительный и минимальный паевой взносы. Используется экспорт `Mutations.Participants.CreateInitialPayment`; `Mutations.Gateway.CreateInitialPayment` — равный алиас той же мутации.

{{ sdk_operation("Mutations.Participants.CreateInitialPayment", "Выставить регистрационный платёж") }}

## 7. Ожидание решения и состояние заявки

Стол перечитывает аккаунт, следит за статусом платежа и заявки, а при отказе может вернуть незавершённую регистрацию к редактированию данных.

{{ sdk_operation("Queries.Accounts.GetAccount", "Прочитать состояние аккаунта и регистрации") }}

{{ sdk_operation("Queries.Branches.GetBranches", "Получить список кооперативных участков") }}

{{ sdk_operation("Mutations.Accounts.ResetRegistration", "Откатить незавершённую регистрацию к редактированию") }}

!!!info "Дальнейшие шаги на стороне кооператива"
    Решение совета, подтверждение платежа и приём пайщика описаны на странице [Принять пайщика](accept.md).
