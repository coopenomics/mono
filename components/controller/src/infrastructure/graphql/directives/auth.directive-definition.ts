import { DirectiveLocation, GraphQLDirective, GraphQLList, GraphQLNonNull, GraphQLString } from 'graphql';

/**
 * Объявление директивы `@auth`, которую декоратор `CouncilField` добавляет к полю объекта.
 *
 * Объявление обязательно: без него graphql-tools отбрасывает аргументы, о
 * которых не знает, — директива продолжает работать, но «молча» теряет часть
 * условий доступа. Именно так потерялся `self`, пока директива держалась на
 * одном лишь `roles`.
 *
 * Отдельным файлом: объявлением пользуются модуль GraphQL и генератор схемы
 * (`scripts/generate-schema.ts`), который печатает схему подграфа ядра без
 * запуска модуля.
 */
export const authDirective = new GraphQLDirective({
  name: 'auth',
  // i18n-ignore: текст автогенерируемой GraphQL-документации директивы для разработчиков API, не интерфейс пайщика
  description: 'Роли кооператива и пути принадлежности, открывающие поле его владельцу',
  locations: [DirectiveLocation.FIELD_DEFINITION, DirectiveLocation.OBJECT],
  args: {
    roles: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)) },
    self: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)) },
  },
});
