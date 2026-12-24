---
tags:
  - Пайщик
  - Разработчик
---

# Реквизиты

Реквизиты — способы, которыми пайщик получает деньги от кооператива: возврат паевого взноса, аванс под отчёт, выплаты по программам.

![Реквизиты пайщика](/assets/new/participant/requisites/01-page.png)

У нового пайщика способов нет, страница предлагает добавить банковскую карту или реквизиты. Кнопка «Добавить» в шапке открывает окно с выбором вида: счёт в банке или номер телефона для системы быстрых платежей. Добавленный способ появляется в списке и предлагается в заявлении на возврат взноса.

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Queries.PaymentMethods.GetPaymentMethods", "Список платёжных методов") }}

{{ sdk_operation("Mutations.PaymentMethods.AddPaymentMethod", "Добавить реквизиты") }}

{{ sdk_operation("Mutations.PaymentMethods.UpdateBankAccount", "Обновить банковский счёт") }}

{{ sdk_operation("Mutations.PaymentMethods.DeletePaymentMethod", "Удалить платёжный метод") }}
