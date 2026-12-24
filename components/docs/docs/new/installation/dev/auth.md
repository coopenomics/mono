## Аутентификация

Рабочий стол входит в систему через CoopID — OIDC-контур `@coopenomics/auth`. Пароль и зашифрованный приватный ключ хранятся в vault'е: пароль проверяется в authentik, ключ расшифровывается локально и подтверждает владение через timestamp-подпись. Платформа выдаёт два токена:

- **Access Token** — короткое время жизни, доступ к API;
- **Refresh Token** — обновляет access token без повторного ввода пароля.

```bash
pnpm add @coopenomics/auth
```

Модуль рассчитан на браузер и Node; токены и vault сохраняются через адаптер, переданный в `configureTokenStorage(storage)`.

### Вход по паролю

```typescript
import { configureOidc, configureCoopId, configureTokenStorage } from '@coopenomics/auth'

configureOidc({ clientId, redirectUri })
configureCoopId({ apiUrl })
configureTokenStorage(storage)

const result = await login({
  issuer: COOPID_ISSUER,
  email: 'member@example.com',
  password: 'пароль',
})
// result: { accessToken, idToken, participantCertificate }
```

Если на аккаунте подключён второй фактор, `login()` выбрасывает `AuthV2Error` с кодом `SecondFactorRequired`; в `details` лежат `challenge_token` и очередь факторов (`email`, `totp`). Код фактора подтверждает `confirmLoginFactor({ challengeToken, code })`, а письмо с кодом повторно запрашивает `resendLoginEmailCode(challengeToken)`. Последний фактор возвращает токены и устанавливает сессию.

### Переход с ключа доступа на пароль

Действующий пайщик, у которого есть только WIF-ключ, задаёт пароль через `migrate()`: владение ключом доказывается подписью, пароль шифрует vault, по умолчанию ключ ротируется в цепи. При регистрации нового аккаунта ключ ещё никому не показывался, поэтому передаётся `rotate: false`.

```typescript
const { username } = await migrate({
  email: 'member@example.com',
  privateKey: '5K...',
  newPassword: 'новый пароль',
  rotate: true,
})
```

### Восстановление доступа

Восстановление идёт по одноразовой ссылке из письма (действует 5 минут): `recover(email)` запрашивает письмо, `recoveryContext(token)` сообщает почту и нужен ли код 2FA, `loginWithMagicLink()` задаёт новый пароль, генерирует новую пару ключей, ротирует ключ в цепи и сразу входит.

```typescript
await recover(email)
const context = await recoveryContext(token) // { email, twoFactorRequired }

await loginWithMagicLink({
  issuer: COOPID_ISSUER,
  email: context.email,
  token,
  totp, // если context.twoFactorRequired
  newPassword: 'новый пароль',
  storage,
})
```

### Выход и восстановление сессии

`logout({ apiUrl, refreshToken, accessToken })` отзывает токены на сервере и всегда затирает локальный keystore и сессию, даже если сервер недоступен. При загрузке страницы `restoreSession()` восстанавливает сохранённую сессию, `getAccessToken()` возвращает действующий access token с обновлением через refresh. Хранилище токенов задаёт `configureTokenStorage()`.

### GraphQL-мутации Auth (совместимость)

В `@coopenomics/sdk` остаются мутации старого контура аутентификации. Рабочий стол пайщика использует CoopID-функции выше; мутации ниже нужны интеграциям, работающим напрямую с GraphQL.

{{ sdk_operation("Mutations.Auth.Login", "Вход по ключу (совместимость)") }}

{{ sdk_operation("Mutations.Auth.Refresh", "Обновить access token") }}

{{ sdk_operation("Mutations.Auth.Logout", "Выйти из системы") }}

## Роли и права доступа

Система поддерживает следующие роли:

- **chairman** — председатель совета (полные права);
- **member** — член совета (ограниченные права);
- **user** — пайщик (минимальные права).

Установка прав доступа происходит автоматически по событиям блокчейна: приём нового пайщика, добавление пайщика в совет кооператива. Проверка прав выполняется для каждого GraphQL-запроса, мутации и подписки.
