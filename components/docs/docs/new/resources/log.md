---
tags:
  - Председатель
  - Член совета
  - Разработчик  
---

## Лог ресурсов

А при переходе на страницу "Лог аренды" можно увидеть факт аренды квот. Помимо времени и сумм он содержит информацию о состоянии доступных вычислительных ресурсов на момент аренды.

<div style="text-align:center;">
  <img src="/assets/new/monitor_log.png" alt="монитор настройки" />
</div>

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

Лог аренды ресурсов и настройки PowerUp хранятся в записи расширения `powerup`; экран читает расширения и обновляет их конфигурацию.

{{ sdk_operation("Queries.Extensions.GetExtensions", "Список расширений и конфигурация PowerUp") }}

{{ sdk_operation("Queries.Extensions.GetExtensionLogs", "Логи расширений") }}

{{ sdk_operation("Mutations.Extensions.UpdateExtension", "Сохранить настройки PowerUp и включение") }}
