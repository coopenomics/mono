---
tags:
  - Председатель
  - Разработчик
---

# Кооперативные участки

Страница ведёт кооперативные участки с их председателями. Участок создаётся за пределами платформы, здесь председатель вносит уже оформленный участок.

![Кооперативные участки](/assets/new/chairman/cooperative-branches/01-page.png)

Строка участка показывает название и председателя участка. Кнопка «Добавить участок» в шапке заводит новый: наименование, адрес, контакты и председатель из числа пайщиков. С трёх участков кооператив переходит на мажоритарную систему управления: действующим пайщикам предлагается выбрать участок и делегировать голос его председателю, новые пайщики выбирают участок при регистрации. Учреждение участка собранием пайщиков описано в приложении [«Кооперативный участок»](/apps/ku/).

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

{{ sdk_operation("Queries.Branches.GetBranches", "Список кооперативных участков") }}

{{ sdk_operation("Mutations.Branches.CreateBranch", "Создать участок") }}

{{ sdk_operation("Mutations.Branches.EditBranch", "Изменить участок") }}

{{ sdk_operation("Mutations.Branches.DeleteBranch", "Удалить участок") }}

{{ sdk_operation("Mutations.Branches.GenerateSelectBranchDocument", "Документ выбора участка пайщиком") }}

{{ sdk_operation("Mutations.Branches.SelectBranch", "Выбор участка пайщиком") }}

{{ sdk_operation("Mutations.Branches.AddTrustedAccount", "Добавить доверенное лицо") }}

{{ sdk_operation("Mutations.Branches.DeleteTrustedAccount", "Удалить доверенное лицо") }}

{{ dev_blockchain_note() }}
