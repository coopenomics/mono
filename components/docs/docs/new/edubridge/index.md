## Разработчикам

Стол образования — приложение каталога `@voskhod/edubridge`. GraphQL-операции имеют префикс `edubridge*` (51 запрос и 53 мутации в схеме приложения) и доступны через общий GraphQL-шлюз узла; фронтенд использует `@coopenomics/sdk` и `@coopenomics/ui-kit`.

**Каталог и ученик**

{{ app_operation("edubridge", "edubridgeCatalog") }}

{{ app_operation("edubridge", "edubridgeCourse") }}

{{ app_operation("edubridge", "edubridgeOpenGroups") }}

{{ app_operation("edubridge", "edubridgeSubscribe") }}

{{ app_operation("edubridge", "edubridgeMyEnrollments") }}

{{ app_operation("edubridge", "edubridgeMyContributions") }}

{{ app_operation("edubridge", "edubridgeMyAssignments") }}

**Администратор школы**

{{ app_operation("edubridge", "edubridgeSections") }}

{{ app_operation("edubridge", "edubridgeCreateCourse") }}

{{ app_operation("edubridge", "edubridgeUpdateCourse") }}

{{ app_operation("edubridge", "edubridgeSetCourseStatus") }}

{{ app_operation("edubridge", "edubridgeCreateGroup") }}

{{ app_operation("edubridge", "edubridgeSetGroupSchedule") }}

{{ app_operation("edubridge", "edubridgePlatformCourses") }}

{{ app_operation("edubridge", "edubridgeSetConnectorCredentials") }}

{{ app_operation("edubridge", "edubridgeSetEconomySettings") }}

{{ app_operation("edubridge", "edubridgeSetTeacherRate") }}

{{ app_operation("edubridge", "edubridgeCreateExpense") }}

**Преподаватель**

{{ app_operation("edubridge", "edubridgeTeacherContractDocument") }}

{{ app_operation("edubridge", "edubridgeTeacherApprovals") }}

{{ app_operation("edubridge", "edubridgeLessonCalendar") }}

{{ app_operation("edubridge", "edubridgeGroupLessons") }}

{{ app_operation("edubridge", "edubridgePlanLesson") }}

{{ app_operation("edubridge", "edubridgeMoveLesson") }}

{{ app_operation("edubridge", "edubridgeCancelLesson") }}

{{ app_operation("edubridge", "edubridgeReportLesson") }}

{{ app_operation("edubridge", "edubridgeSubmitContribution") }}

**Выплаты и возвраты**

{{ app_operation("edubridge", "edubridgeRequestShareReturn") }}

{{ app_operation("edubridge", "edubridgeMySettlement") }}

{{ app_operation("edubridge", "edubridgeMyGuarantees") }}

{{ app_operation("edubridge", "edubridgeGuaranteeStatement") }}

Полный перечень — в `schema.graphql` приложения `@voskhod/edubridge`.
