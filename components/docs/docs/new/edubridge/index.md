# Образование

Образование — приложение обучения в кооперативе. Кооператив ведёт каталог
курсов и групп, ученик записывает на курс себя или другого обучающегося и
вносит взносы по месяцам, преподаватель проводит занятия и отчитывается о них,
расчёты с преподавателем и гарантия ученику идут по правилам программы.

Ученик — пайщик, который подписал оферту программы. Обучающийся — тот, кто
проходит курс: сам ученик или член его семьи. По условиям программы ученик
записывает на курсы себя и членов семьи. У одного ученика может быть несколько обучающихся.

Документация разбита по рабочим столам: кто за столом сидит, что видит и
какие действия ему доступны.

<div class="grid cards blago-cards" markdown>

-   :material-shield-account-outline:{ .lg .middle } &nbsp; **Стол администратора**

    ---

    Подключение приложения, разделы и курсы, календарь школы, площадки,
    преподаватели, ученики, взносы преподавателей и экономика программы.

    [:octicons-arrow-right-24: Открыть](admin/)

-   :material-account-school-outline:{ .lg .middle } &nbsp; **Стол ученика**

    ---

    Каталог курсов, карточка курса, подключение к столу, обучающиеся и
    подписки.

    [:octicons-arrow-right-24: Открыть](member/)

-   :material-human-male-board:{ .lg .middle } &nbsp; **Стол преподавателя**

    ---

    Подключение к столу, профиль, назначения, календарь, отчёты и расчёты.

    [:octicons-arrow-right-24: Открыть](teacher/)

</div>

## Разработчикам

Стол образования — приложение каталога `@voskhod/edubridge`. GraphQL-операции имеют префикс `edubridge*` (51 запрос и 53 мутации в схеме приложения) и доступны через общий GraphQL-шлюз узла; фронтенд использует `@coopenomics/sdk` и `@coopenomics/ui-kit`.

- **Каталог и ученик:** `edubridgeCatalog`, `edubridgeCourse`, `edubridgeOpenGroups`, `edubridgeSubscribe`, `edubridgeMyEnrollments`, `edubridgeMyContributions`, `edubridgeMyAssignments`.
- **Администратор школы:** `edubridgeSections`, `edubridgeCreateCourse`, `edubridgeUpdateCourse`, `edubridgeSetCourseStatus`, `edubridgeCreateGroup`, `edubridgeSetGroupSchedule`, `edubridgePlatformCourses`, `edubridgeSetConnectorCredentials`, `edubridgeSetEconomySettings`, `edubridgeSetTeacherRate`, `edubridgeCreateExpense`.
- **Преподаватель:** `edubridgeLessonCalendar`, `edubridgeGroupLessons`, `edubridgePlanLesson`, `edubridgeMoveLesson`, `edubridgeCancelLesson`, `edubridgeReportLesson`, `edubridgeSubmitContribution`, `edubridgeTeacherContracts`.
- **Выплаты и возвраты:** `edubridgeRequestShareReturn`, `edubridgeMySettlement`, `edubridgeMyGuarantees`, `edubridgeGuaranteeStatement`.

Полный перечень — в `schema.graphql` приложения `@voskhod/edubridge`.
