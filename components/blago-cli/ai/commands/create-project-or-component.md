### Blago Create Project / Component

Создание корневых проектов и компонентов внутри проектов через `blago`:

```bash
# Корневой кооперативный проект (on-chain + БД)
blago create project "<title>" ["<description>"] [--invite "<text>"]

# Локальный (личный) проект
blago create project "<title>" ["<description>"] --local

# Компонент внутри корневого проекта (по id из project.md или пути)
blago create component <project_id_or_path> "<title>" ["<description>"] [--invite "<text>"]
```

После выполнения CLI выводит относительный путь к созданному файлу (`<id>-<slug>/project.md` или `<project>/components/<id>-<slug>/component.md`), обновляет `.blago/index.json`, `INDEX.md` и добавляет файл в staging.

Ограничения:
- Компонент создаётся только внутри корневого проекта, не внутри другого компонента.
- Если `<description>` не указано, на сервер передаётся текст заголовка.
- После редактирования описания в `.md` синхронизируйте изменения через `blago add <id> && blago push`.
