---
tags:
  - Председатель
---

# Экосистема

Страница «Экосистема» показывает кооперативы сети, которые подключили Стол заказов. Межкооперативная торговля между ними включится позже.

![Экосистема](/assets/new/marketplace/chairman/ecosystem/01-ecosystem.png)

Блок «Текущий кооператив» подтверждает, что кооператив установил приложение. Блок «Другие кооперативы» перечислит соседние кооперативы с приложением, когда они подключатся. Пока он пуст.

## Разработчикам

Экосистема кооперативов сети, подключивших Стол заказов.

{{ sdk_operation("Queries.System.GetCooperativesRegistry", "Реестр кооперативов") }}

{{ sdk_operation("Queries.System.GetProviderConnectionCatalog", "Каталог услуг подключения") }}

{{ app_operation("marketplace", "marketplaceGetEconomySettings", "Настройки экономики") }}

{{ app_operation("marketplace", "marketplaceWhoAmI", "Контекст пайщика") }}
