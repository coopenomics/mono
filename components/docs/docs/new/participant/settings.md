---
tags:
  - Пайщик
---

# Настройки

Настройки ведут вход пайщика: пароль, подтверждение входа и сессии на устройствах.

![Настройки пайщика](/assets/new/participant/settings/01-page.png)

Блок «Пароль для входа» показывает, настроен ли вход по паролю вместо ключа, кнопка «Сменить пароль» меняет его. Блок «Подтверждение входа» добавляет второй шаг: код из приложения-аутентификатора, кнопка «Подключить» привязывает приложение, либо одноразовый код на почту, его включает переключатель. Блок «Активные сессии и устройства» перечисляет, где выполнен вход, с браузером, адресом и временем активности. Незнакомую сессию кнопка «Завершить» закрывает, а «Завершить все остальные» закрывает все прочие сессии. Блок «PIN-код устройства» — дополнительный барьер от посторонних на этом устройстве, кнопка «Установить PIN» задаёт его.

![Выход из кооператива](/assets/new/participant/settings/02-exit-card.png)

Внизу страницы блок «Выход из кооператива». Участие добровольное, но выход необратим: после одобрения Советом участие прекращается, а для возобновления нужно проходить регистрацию заново. Кнопка «Выйти из кооператива» открывает окно с порядком выхода.

![Как проходит выход](/assets/new/participant/settings/03-exit-dialog.png)

Окно «Как проходит выход» перечисляет шаги: система готовит заявление на выход, его нужно прочитать и подписать, вместе с заявлением подписывается аннулирование соглашений по программам, паевой взнос и остатки кошельков возвращаются на реквизиты пайщика. Кнопка «Написать заявление» готовит документ.

## Разработчикам

{{ dev_schema_source() }}

{{ sdk_install() }}

Настройки входа и сессии ведутся мутациями `AccountSecurity`; смена пароля идёт через `@coopenomics/auth` (`migrate`), а выход из кооператива — через `MembershipExit`.

{{ sdk_operation("Queries.AccountSecurity.GetLoginFactors", "Факторы входа пайщика") }}

{{ sdk_operation("Mutations.AccountSecurity.SetLoginFactors", "Включить или выключить факторы входа") }}

{{ sdk_operation("Mutations.AccountSecurity.EnrollTwoFactor", "Подключить приложение-аутентификатор") }}

{{ sdk_operation("Mutations.AccountSecurity.ActivateTwoFactor", "Включить двухфакторную защиту") }}

{{ sdk_operation("Mutations.AccountSecurity.DisableTwoFactor", "Выключить двухфакторную защиту") }}

{{ sdk_operation("Queries.AccountSecurity.GetSessions", "Активные сессии и устройства") }}

{{ sdk_operation("Mutations.AccountSecurity.RevokeSession", "Завершить сессию") }}

{{ sdk_operation("Mutations.AccountSecurity.RevokeAllSessions", "Завершить все остальные сессии") }}

{{ sdk_operation("Queries.MembershipExit.GetMembershipExit", "Текущее заявление на выход") }}

{{ sdk_operation("Queries.MembershipExit.MembershipExitReturnPreview", "Предварительный расчёт возврата") }}

{{ sdk_operation("Mutations.MembershipExit.GenerateMembershipExitApplication", "Сгенерировать заявление на выход") }}

{{ sdk_operation("Mutations.MembershipExit.GenerateProgramAgreementsAnnulment", "Сгенерировать аннулирование соглашений программ") }}

{{ sdk_operation("Mutations.MembershipExit.CreateMembershipExit", "Подать заявление на выход") }}

{{ sdk_operation("Mutations.MembershipExit.CancelMembershipExit", "Отменить заявление на выход") }}

{{ sdk_operation("Mutations.MembershipExit.ConfirmMembershipExit", "Подтвердить выход из кооператива") }}

{{ sdk_operation("Mutations.MembershipExit.GenerateMembershipExitDecision", "Сгенерировать решение совета о выходе") }}
