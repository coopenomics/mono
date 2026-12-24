---
tags:
  - Пайщик
  - Вход
generated_by: docs-harness
scenario: auth/signup
---

# Вступить в пайщики

В кооперативе два пути получить доступ к цифровому рабочему столу:

1. **Вступить в пайщики** — пройти регистрацию нового пайщика: заполнить заявление, подписать документы, оплатить вступительный и минимальный паевой взносы и дождаться решения совета. Пошагово — ниже на этой странице.
2. **Принять пайщика** — совет вносит действующего пайщика (принятого по бумажному заявлению) в реестр и приглашает его выпустить подпись. Это сценарий совета: он описан в разделе [Принять пайщика](accept.md) и в [Реестре пайщиков](../council/participants.md); приглашённый пайщик задаёт пароль по ссылке из письма.

После приёма пайщик входит на странице [Вход в систему](../auth/signin.md) по почте и паролю, а если забыл пароль или потерял ключ — восстанавливает доступ по ссылке из письма на странице [Восстановление доступа](../auth/recover.md).

```mermaid
flowchart LR
    A[Заполнение заявления] --> B[Подписание заявления и соглашений]
    B --> C[Оплата вступительного и минимального паевого взносов]
    C --> D[Решение совета]
    D --> E[Вход в систему]
```

Мастер вступления занимает около десяти минут и состоит из коротких шагов: заявление, электронная подпись документов, вступительный и минимальный паевой взносы и решение совета. После оплаты заявка уходит на рассмотрение совета. Слева мастер показывает нумерованный список шагов; их число меняется, если доступен выбор программы участия или кооперативного участка.

Начать можно со страницы входа кнопкой **«Регистрация»** или открыть сразу `/:coopname/auth/signup`.

## Электронная почта

![Экран вступления в пайщики: шаг «Электронная почта»](/assets/new/registration/join/01-email-empty.png)

Введите **электронную почту**, которую будете использовать для входа и
уведомлений кооператива. Кнопка **«Продолжить»** загорается после того, как
сервер подтвердит, что адрес свободен.

![Почта введена — кнопка «Продолжить» активна](/assets/new/registration/join/02-email-filled.png)

Если адрес уже зарегистрирован, форма подскажет войти или восстановить доступ.
Если в кооперативе доступна «Карта кооператора», здесь же есть кнопка
**«Зарегистрироваться по карте кооператора»** — анкета перенесётся из
кооператива, где вас уже приняли.

## Код из письма

На указанный адрес придёт письмо с шестизначным кодом — так платформа
убеждается, что письма кооператива до вас доходят.

![Подтверждение почты: шесть ячеек для кода из письма](/assets/new/registration/join/03-email-code.png)

Введите шесть цифр из письма. Форма подтвердит код сама; если письмо не
пришло — **«Отправить код повторно»**, если ошиблись адресом — **«Изменить
адрес»**.

## Заявление на вступление

Выберите **тип аккаунта**:

![Выбор типа аккаунта: Физлицо, ИП или Организация](/assets/new/registration/join/04-account-type.png)

- **Физлицо** — гражданин, частное лицо.
- **ИП** — индивидуальный предприниматель.
- **Организация** — юридическое лицо (ООО, кооператив и др.).

От типа зависит форма заявления и размер вступительного взноса. Для физлица
заполните ФИО, адрес регистрации, дату рождения и телефон.

![Форма заявления физлица заполнена](/assets/new/registration/join/05-individual-form.png)

Обязательно отметьте согласие на обработку персональных данных (ссылка
открывает политику конфиденциальности). Без него кнопка **«Продолжить»**
неактивна.

Если в кооперативе несколько программ участия, следующим шагом появится выбор
**программы участия**; если подключены анкеты расширений — шаг **«Расскажите о
себе»**. Оба шага показываются только когда они действительно нужны.

## Программа участия

Набор программ зависит от **установленных в кооперативе приложений**. Если программа одна, шаг пропускается; если программ несколько — выберите карточку программы, в которой хотите участвовать, и нажмите **«Продолжить»**. В демо-кооперативе это «Программа Генерация» и «Программа Благорост».

![Выбор программы участия: карточки программ](/assets/new/registration/join/06-program.png)

Некоторые программы при вступлении запрашивают **дополнительную анкету** — например, «Генерация» просит сопроводительное письмо и ссылку на резюме, а «Благорост» и «Стол заказов» дополнительных полей не требуют. Такие требования описываются в документации соответствующего приложения/программы; на шаге вступления появится только её анкета.

## Пароль входа

![Шаг «Пароль для входа»: два поля пароля](/assets/new/registration/join/07-password.png)

Придумайте **пароль** и повторите его. Пароль понадобится для входа в
кооператив с любого устройства; ключ цифровой подписи создаётся автоматически
и хранится в зашифрованном виде — доступ к нему открывает только ваш пароль.
Требования к паролю показаны подсказкой под полем.

Если у кооператива настроены **кооперативные участки**, после пароля нужно
выбрать свой участок.

## Проверка заявления и согласий

![Шаг «Проверьте заявление»: текст заявления и флажки соглашений](/assets/new/registration/join/08-read-statement.png)

Платформа формирует заявление на вступление с вашими данными и реквизитами
кооператива. Прочитайте его и отметьте все флажки согласия: с документами
программы (например, положение о ЦПП, соглашение об электронной подписи,
политика обработки персональных данных, пользовательское соглашение) и
**Уставом кооператива**. Только после этого станет доступна кнопка
**«Продолжить»**.

## Собственноручная подпись

![Шаг «Подпишите заявление»: пустая область для подписи](/assets/new/registration/join/09-sign-statement.png)

Оставьте подпись мышью или пальцем в рамке — она будет объединена с вашей
электронной подписью и подписана вашим ключом вместе с соглашениями.

![Подпись нанесена на холст](/assets/new/registration/join/10-sign-statement-drawn.png)

Нажмите **«Продолжить»**: заявление, соглашения и документы программы
подписываются электронной подписью и отправляются в кооператив.

## Вступительный взнос

![Шаг «Вступительный взнос»: сумма, назначение платежа, QR-код и кнопки «Скачать QR» / «Показать реквизиты»](/assets/new/registration/join/11-pay-initial.png)

Платформа выставляет счёт на **вступительный и минимальный паевой взносы**:
показывает сумму, назначение платежа и QR-код; кнопка **«Скачать QR»**
сохраняет код картинкой, **«Показать реквизиты»** открывает банковские реквизиты
для ручного перевода. Комиссия платёжного провайдера, если она есть,
показывается в строке над суммой.

Оплата производится только с **банковского счёта вступающего пайщика**. При
поступлении денег со счёта другого лица платёж аннулируется, а вступление
приостанавливается.

## Решение совета

После поступления оплаты заявка уходит на рассмотрение совета. Экран
**«Решение совета»** показывает статус:

- **«Ожидаем поступление оплаты»** — счёт выставлен, деньги ещё не дошли; кнопка **«Перейти к оплате»** возвращает к QR-коду и реквизитам;
- **«Ожидаем решение совета»** — платёж принят, совет рассматривает заявление (обычно 1–2 рабочих дня, максимум до 30 дней);
- при положительном решении — уведомление, экран **«Добро пожаловать»** с текстом «Совет кооператива принял положительное решение о приёме Вас в пайщики…» и кнопка **«Открыть кошелёк»**;
- при отказе платёж возвращается, экран сообщает причину и предлагает **«Подать заявку заново»** или **«Исправить данные»**; если отклонил председатель, доступны **«Повторить оплату»** и **«Исправить данные»**.

!!!info "Как принять пайщика со стороны кооператива"
    Порядок действий совета и председателя при приёме заявки описан в разделах
    [Принять пайщика](accept.md), [Реестр пайщиков](../council/participants.md) и [Реестр платежей](../council/payments.md).

## Разработчикам

{{ dev_schema_source() }}

### Конфигурация регистрации

{{ get_sdk_doc("Queries", "System", "GetRegistrationConfig") }} | {{ get_graphql_doc("query.getRegistrationConfig") }}

{{ get_typedoc_desc("Queries.System.GetRegistrationConfig") }}

{{ get_typedoc_input("Queries.System.GetRegistrationConfig") }}

Результат:

{{ get_typedoc_definition("Queries.System.GetRegistrationConfig", "IOutput") }}

### Зарегистрировать аккаунт

{{ get_sdk_doc("Mutations", "Accounts", "RegisterAccount") }} | {{ get_graphql_doc("Mutation.registerAccount") }}

{{ get_typedoc_desc("Mutations.Accounts.RegisterAccount") }}

{{ get_typedoc_input("Mutations.Accounts.RegisterAccount") }}

Результат:

{{ get_typedoc_definition("Mutations.Accounts.RegisterAccount", "IOutput") }}

### Подтвердить адрес электронной почты

{{ get_graphql_doc("Mutation.verifyEmail") }}

Отдельного экспортируемого модуля в `@coopenomics/sdk` для этой мутации нет.

### Сгенерировать пакет документов регистрации

{{ get_sdk_doc("Mutations", "Registration", "GenerateRegistrationDocuments") }} | {{ get_graphql_doc("Mutation.generateRegistrationDocuments") }}

{{ get_typedoc_desc("Mutations.Registration.GenerateRegistrationDocuments") }}

{{ get_typedoc_input("Mutations.Registration.GenerateRegistrationDocuments") }}

Результат:

{{ get_typedoc_definition("Mutations.Registration.GenerateRegistrationDocuments", "IOutput") }}

### Соглашение о ЦПП «Цифровой кошелёк»

{{ get_sdk_doc("Mutations", "Agreements", "GenerateWalletAgreement") }} | {{ get_graphql_doc("Mutation.generateWalletAgreement") }}

{{ get_typedoc_desc("Mutations.Agreements.GenerateWalletAgreement") }}

{{ get_typedoc_input("Mutations.Agreements.GenerateWalletAgreement") }}

Результат:

{{ get_typedoc_definition("Mutations.Agreements.GenerateWalletAgreement", "IOutput") }}

### Политика конфиденциальности

{{ get_sdk_doc("Mutations", "Agreements", "GeneratePrivacyAgreement") }} | {{ get_graphql_doc("Mutation.generatePrivacyAgreement") }}

{{ get_typedoc_desc("Mutations.Agreements.GeneratePrivacyAgreement") }}

{{ get_typedoc_input("Mutations.Agreements.GeneratePrivacyAgreement") }}

Результат:

{{ get_typedoc_definition("Mutations.Agreements.GeneratePrivacyAgreement", "IOutput") }}

### Соглашение об электронной подписи

{{ get_sdk_doc("Mutations", "Agreements", "GenerateSignatureAgreement") }} | {{ get_graphql_doc("Mutation.generateSignatureAgreement") }}

{{ get_typedoc_desc("Mutations.Agreements.GenerateSignatureAgreement") }}

{{ get_typedoc_input("Mutations.Agreements.GenerateSignatureAgreement") }}

Результат:

{{ get_typedoc_definition("Mutations.Agreements.GenerateSignatureAgreement", "IOutput") }}

### Пользовательское соглашение

{{ get_sdk_doc("Mutations", "Agreements", "GenerateUserAgreement") }} | {{ get_graphql_doc("Mutation.generateUserAgreement") }}

{{ get_typedoc_desc("Mutations.Agreements.GenerateUserAgreement") }}

{{ get_typedoc_input("Mutations.Agreements.GenerateUserAgreement") }}

Результат:

{{ get_typedoc_definition("Mutations.Agreements.GenerateUserAgreement", "IOutput") }}

### Зарегистрировать пайщика

{{ get_sdk_doc("Mutations", "Participants", "RegisterParticipant") }} | {{ get_graphql_doc("Mutation.registerParticipant") }}

{{ get_typedoc_desc("Mutations.Participants.RegisterParticipant") }}

{{ get_typedoc_input("Mutations.Participants.RegisterParticipant") }}

Результат:

{{ get_typedoc_definition("Mutations.Participants.RegisterParticipant", "IOutput") }}

### Сохранить ключ (WIF)

{{ get_sdk_doc("Mutations", "System", "SetWif") }} | {{ get_graphql_doc("Mutation.setWif") }}

{{ get_typedoc_desc("Mutations.System.SetWif") }}

{{ get_typedoc_input("Mutations.System.SetWif") }}

Результат:

{{ get_typedoc_definition("Mutations.System.SetWif", "IOutput") }}

### Вход в систему

{{ get_sdk_doc("Mutations", "Auth", "Login") }} | {{ get_graphql_doc("Mutation.login") }}

{{ get_typedoc_desc("Mutations.Auth.Login") }}

{{ get_typedoc_input("Mutations.Auth.Login") }}

Результат:

{{ get_typedoc_definition("Mutations.Auth.Login", "IOutput") }}

### Создать начальный платёж

{{ get_sdk_doc("Mutations", "Gateway", "CreateInitialPayment") }} | {{ get_graphql_doc("Mutation.createInitialPayment") }}

{{ get_typedoc_desc("Mutations.Gateway.CreateInitialPayment") }}

{{ get_typedoc_input("Mutations.Gateway.CreateInitialPayment") }}

Результат:

{{ get_typedoc_definition("Mutations.Gateway.CreateInitialPayment", "IOutput") }}

### Создать платёж (депозит)

{{ get_sdk_doc("Mutations", "Gateway", "CreateDepositPayment") }} | {{ get_graphql_doc("Mutation.createDepositPayment") }}

{{ get_typedoc_desc("Mutations.Gateway.CreateDepositPayment") }}

{{ get_typedoc_input("Mutations.Gateway.CreateDepositPayment") }}

Результат:

{{ get_typedoc_definition("Mutations.Gateway.CreateDepositPayment", "IOutput") }}

