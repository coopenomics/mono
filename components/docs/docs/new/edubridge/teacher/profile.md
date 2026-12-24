# Профиль преподавателя

Профиль показывает договор участия, ставку за час и курсы преподавателя. Слева карточка преподавателя с числом курсов и назначений. Ставку за час назначает администратор программы.

![Профиль преподавателя](/assets/new/edubridge/teacher/profile/01-profile.png)

Справа договор участия в хозяйственной деятельности. Это номер, даты подписей преподавателя и председателя и состояние. Внизу курсы с периодом ведения и состоянием назначения.

![Окно «О себе»](/assets/new/edubridge/teacher/profile/02-about.png)

Кнопка «Изменить» в блоке «О себе» открывает окно с текстом. Текст видят администратор и ученики на карточке курса.

## Разработчикам

Профиль преподавателя: о себе, договор участия, ставка и курсы.

{{ app_operation("edubridge", "edubridgeMyTeacherProfile", "Мой профиль преподавателя") }}

{{ app_operation("edubridge", "edubridgeSaveTeacherProfile", "Изменить рассказ о себе и ставку") }}

{{ app_operation("edubridge", "edubridgeMyContract", "Мой договор участия") }}

{{ app_operation("edubridge", "edubridgeMyContractDocument", "Подписанный договор") }}

{{ app_operation("edubridge", "edubridgeMyTeachingGroups", "Идущие группы курсов") }}

{{ app_operation("edubridge", "edubridgeMyAssignments", "Мои назначения") }}

{{ app_operation("edubridge", "edubridgeMyLessons", "Мои занятия") }}
