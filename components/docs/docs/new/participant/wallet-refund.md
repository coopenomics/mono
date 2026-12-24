---
tags:
  - Пайщик
  - Разработчик
---

# Возврат взноса

Возврат паевого взноса начинается с заявления пайщика. Заявление направляется в совет кооператива, после решения совета кассир переводит деньги на реквизиты пайщика.

![Заявление на возврат](/assets/new/participant/wallet/04-withdraw.png)

Кнопка «Получить возврат» в шапке кошелька открывает заявление. Пайщик указывает сумму в пределах доступного остатка главного кошелька и выбирает способ получения из своих [реквизитов](requisites.md). Кнопка «Создать заявление» собирает документ, пайщик подписывает его ключом, и вопрос встаёт в повестку совета. Ход возврата виден на странице [«Платежи»](payments.md), само заявление лежит в [документах](documents.md).

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Mutations.Wallet.GenerateReturnByMoneyStatementDocument", "Заявление на возврат (генерация документа)") }}

{{ sdk_operation("Mutations.Wallet.GenerateReturnByMoneyDecisionDocument", "Решение по возврату (генерация документа)") }}

{{ sdk_operation("Queries.Gateway.GetPayments", "Список платежей") }}

{{ sdk_operation("Mutations.Gateway.SetPaymentStatus", "Изменить статус платежа") }}

{{ sdk_operation("Queries.Wallet.GetProgramWallet", "Баланс программного кошелька") }}
