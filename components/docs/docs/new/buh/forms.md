---
tags:
  - Бухгалтер
  - Председатель
---

# Список форм

Вкладка «Список форм» перечисляет формы отчётности, которые кооператив сдаёт в налоговую и фонды.

![Список форм](/assets/new/buh/forms/01-page.png)

Строка формы показывает название, периодичность, срок сдачи и готовность реквизитов. Бухгалтерский баланс сдаётся раз в год до 31 марта следующего года. 6-НДФЛ, расчёт по страховым взносам (РСВ) и 4-ФСС (ЕФС-1) сдаются ежеквартально до 25 числа месяца после квартала. Персонифицированные сведения (ПСВ) сдаются ежемесячно до 25 числа следующего месяца; за март, июнь, сентябрь и декабрь они не сдаются, потому что закрываются отчётом РСВ.

Когда части реквизитов не хватает, колонка «Готовность» показывает «Не все реквизиты заполнены», а справа появляется кнопка «Заполнить реквизиты». После заполнения из строки формы собирается отчёт за период, готовый файл попадает в архив.

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Queries.Reports.GetAvailableReports", "Доступные формы отчётности") }}

{{ sdk_operation("Queries.Reports.GetReport", "Сгенерированный отчёт") }}

{{ sdk_operation("Queries.Reports.GetReportHistory", "История отчётов") }}

{{ sdk_operation("Queries.Reports.GetReportDraft", "Черновик формы отчёта") }}

{{ sdk_operation("Queries.Reports.ListReportDrafts", "Список черновиков") }}

{{ sdk_operation("Mutations.Reports.SaveReportDraft", "Сохранить черновик отчёта") }}

{{ sdk_operation("Mutations.Reports.DeleteReportDraft", "Удалить черновик отчёта") }}

{{ sdk_operation("Queries.Reports.BuildInitialReportEdits", "Начальные данные формы отчёта") }}

{{ sdk_operation("Queries.Reports.ValidateReportEdits", "Проверить данные формы отчёта") }}

{{ sdk_operation("Queries.Reports.CheckReportReadiness", "Проверить готовность реквизитов") }}

{{ sdk_operation("Mutations.Reports.GenerateReportFromEdits", "Сгенерировать отчёт из формы") }}
