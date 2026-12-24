---
tags:
  - Разработчик
---

# Макросы документации (кратко)

Эти макросы подключаются через `main.py` и работают прямо в MD-файлах MkDocs.

- `{{ get_sdk_doc("Mutations", "Gateway", "CreateDepositPayment") }}` — ссылка на SDK. Используется полное имя из `docs/sdk/modules/*.html` без `.html`. Структура: `root namespace` (`Mutations`/`Queries`/`Classes`) → `подпространство` → `метод`.
- `{{ get_graphql_doc("Mutation.createDepositPayment") }}` — ссылка на SpectaQL. Формат: `Mutation|Query|Subscription.<имя_поля_как_в_схеме>`.
- `{{ get_typedoc_input("Mutations.Gateway.CreateDepositPayment") }}` — пример вызова с типами `IInput`.
- `{{ get_typedoc_definition("Mutations.Gateway.CreateDepositPayment", "IOutput") }}` — структура интерфейса (или любого указанного имени).
- `{{ get_typedoc_desc("Classes.Canvas") }}` / `{{ get_typedoc_value("Zeus.PaymentStatus") }}` — описание/значение из `typedoc.json`.
- `{{ get_class_doc("Classes.Canvas") }}` / `{{ get_class_doc("Classes.Canvas", "getSignature") }}` — ссылка на класс или метод класса.

## Аккордеон операции SDK

Для страниц «Разработчикам» одна строка собирает свёрнутый блок операции целиком
(ссылки на SDK и GraphQL, описание TypeDoc, пример вызова через SDK и `IOutput`):

```markdown
{{ sdk_operation("Mutations.Accounts.RegisterAccount", "Зарегистрировать аккаунт") }}
{{ sdk_operation("Queries.Auth.IsEmailRegistered", "Проверить, свободна ли почта") }}
```

- Блоки — независимые `<details>`: можно раскрыть сразу несколько; по умолчанию все свёрнуты.
- Заголовок — путь SDK (`Mutations.Accounts.RegisterAccount`) и подпись на русском.
- `graphql="Mutation.chairmanConfirmApprove"` — явная ссылка GraphQL, если имя поля в схеме
  не совпадает с последним сегментом пути SDK.
- `expanded=True` — раскрыть блок сразу (по умолчанию свёрнут).
- `{{ sdk_class("Classes.Document", "Подпись документа ключом") }}` — такой же блок для
  вспомогательного класса SDK.
- `{{ sdk_type("SignedBlockchainDocument", "Подписанный документ") }}` — свёрнутый блок
  типа/интерфейса из TypeDoc.
- `{{ sdk_install() }}` — команда установки `@coopenomics/sdk` и ссылка на общий гайд SDK.

Ручные `<details>` тоже работают (нужен атрибут `markdown="1"`):

```markdown
<details markdown="1">
<summary>Результат</summary>

{{ get_typedoc_definition("Mutations.Accounts.RegisterAccount", "IOutput") }}

</details>
```

Файлы-источники:

- SDK HTML/typedoc: `docs/sdk/**` (ключи для `get_sdk_doc` = имена файлов без `.html`).
- GraphQL документация: `graphql/index.html` (якоря `mutation-...`, `query-...`).
- TypeDoc JSON: `mono-repo/components/sdk/docs/typedoc.json` (нужен для `get_typedoc_*`).

Быстрая проверка:

- `python check_all_links.py` — ищет все `get_sdk_doc` со сломанными ссылками.
- `python check_sdk_methods.py` — выводит найденные SDK-методы.
- `python check_sdk_methods2.py` — тестовые вызовы макроса по выбранным методам.
