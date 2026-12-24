---
tags:
  - Председатель
  - Член совета
  - Разработчик  
---

## Настройки ресурсов

При переходе на страницу "Настройки аренды", которая доступна только председателю совета, можно увидеть и настроить сумму минимальной квоты и пороги, на которых срабатывает пополнение. 

<div style="text-align:center;">
  <img src="/assets/new/monitor_settings.png" alt="монитор настройки" />
</div>

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

Настройки аренды сохраняются в конфигурации расширения `powerup` мутацией `updateExtension`.

{{ sdk_operation("Queries.Extensions.GetExtensions", "Текущая конфигурация PowerUp") }}

{{ sdk_operation("Mutations.Extensions.UpdateExtension", "Сохранить настройки аренды") }}
