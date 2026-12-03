import { InnerAccountType } from '@coopenomics/innercoop';
import { AccountType as SchemaAccountType } from '@coopenomics/extension-kit';

/**
 * Тип аккаунта в коде ядра — перечень контракта `@coopenomics/innercoop`: с
 * ним сверяются расширения. Здесь он доступен под привычным ядру именем.
 */
export { InnerAccountType as AccountType };

/**
 * Тип аккаунта в схеме — перечисление SDK (`@coopenomics/extension-sdk/graphql`): его же
 * регистрируют приложения, и федерация сводит одно перечисление. Поля схемы
 * ссылаются на него: `@Field(() => SchemaAccountType)`. Своей регистрации у
 * ядра нет — два объекта с именем `AccountType` Nest в схему не сводит.
 */
export { SchemaAccountType };

// Значения обоих перечислений обязаны совпадать: ядро пишет в поля схемы
// значения InnerAccountType.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _accountTypeValuesMatch: Same<`${InnerAccountType}`, `${SchemaAccountType}`> = true;
void _accountTypeValuesMatch;
