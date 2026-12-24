---
tags:
  - Пайщик
---

# Раздел пайщика

Личный кабинет пайщика — цифровой рабочий стол кооператива. Здесь пайщик
вступает в кооператив, входит в систему и восстанавливает доступ, а затем
видит свои взносы, удостоверение, документы, платежи и собрания.

- [Вступить в пайщики](../registration/join.md) — как пройти регистрацию нового пайщика.
- [Вход в систему](../auth/signin.md) и [восстановление доступа](../auth/recover.md).
- [Кошелёк](wallet.md): обзор, [паевой взнос](wallet-topup.md), [возврат взноса](wallet-refund.md).
- [Удостоверение](profile.md), [карта кооператора](cardcoop.md), [реквизиты](requisites.md), [документы](documents.md), [платежи](payments.md), [собрания](meetings.md), [контакты](contacts.md), [настройки](settings.md).

## Разработчикам

Разделы личного кабинета пайщика собраны из SDK-операций и классов: аккаунт — `Queries.Accounts.GetAccount`, кошелёк — `Queries.Wallet.GetProgramWallet` / `GetProgramWallets`, платежи — `Queries.Gateway.GetPayments`, документы — `Queries.Documents.GetDocuments`, реквизиты — `Queries.PaymentMethods.GetPaymentMethods`, сессии и 2FA — `Queries.AccountSecurity.GetSessions` / `GetLoginFactors`, выход из кооператива — `Mutations.MembershipExit.*`. Технические разделы находятся на страницах разделов; общий пакет — `@coopenomics/sdk`, аутентификация — `@coopenomics/auth`.
