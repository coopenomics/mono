import { Field, ObjectType } from '@nestjs/graphql';

/**
 * О приложении каталога (487-42): страница приложения, шаги после установки
 * и издатель. Тексты пишет издатель так же, как писались встроенные
 * приложения ядра: CATALOG.md и INSTALL.md рядом с package.json.
 */
@ObjectType('CatalogAppAbout')
export class CatalogAppAboutDTO {
  @Field(() => String, { description: 'Пакет каталога, например @voskhod/greetings' })
  packageId!: string;

  @Field(() => String, { nullable: true, description: 'Действующая версия пакета в каталоге' })
  version?: string | null;

  @Field(() => String, { nullable: true, description: 'Название приложения. Пусто — издатель не указал' })
  title?: string | null;

  @Field(() => String, { nullable: true, description: 'Короткое описание приложения в одну строку' })
  description?: string | null;

  @Field(() => String, { nullable: true, description: 'Страница приложения в Markdown. Пусто — издатель её не написал' })
  catalogMd?: string | null;

  @Field(() => String, { nullable: true, description: 'Шаги после установки в Markdown. Пусто — шагов нет' })
  installMd?: string | null;

  @Field(() => String, { description: 'Издатель: сокращённое наименование кооператива либо его учётное имя' })
  publisher!: string;
}
