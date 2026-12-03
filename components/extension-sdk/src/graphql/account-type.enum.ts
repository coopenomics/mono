import { registerEnumType } from '@nestjs/graphql';

/**
 * Тип аккаунта пайщика в схеме.
 *
 * Значения те же, что у `InnerAccountType` из `@coopenomics/innercoop`. Своё
 * перечисление здесь — не повтор, а граница пакетов: SDK от контрактов ядра не
 * зависит, иначе каркас `extension-kit` получил бы зависимость от `innercoop`
 * через SDK (INV-007). Ядро держит в коде `InnerAccountType`, а в схеме
 * ссылается на это перечисление; совпадение значений ядро проверяет при сборке
 * типов (`application/account/enum/account-type.enum.ts` контроллера).
 *
 * Регистрация в схеме одна — в этом файле: два объекта перечисления с именем
 * `AccountType` Nest в одну схему не сводит.
 */
export enum AccountType {
  individual = 'individual',
  entrepreneur = 'entrepreneur',
  organization = 'organization',
}

registerEnumType(AccountType, { name: 'AccountType', description: 'Тип аккаунта пользователя в системе' });
