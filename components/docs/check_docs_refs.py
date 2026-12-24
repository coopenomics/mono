#!/usr/bin/env python3
"""Проверка технических ссылок документации по TypeDoc SDK и GraphQL-схеме.

Запускается в CI после Generate GraphQL schema и Generate SDK documentation.
Ищет в components/docs/docs/new/**/*.md вызовы макросов sdk_operation,
sdk_class, sdk_type, get_sdk_doc, get_typedoc_*, get_graphql_doc и сверяет их
с typedoc.json и schema.gql. Возвращает ненулевой код при битых ссылках.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "components" / "docs" / "docs" / "new"
TYPEDOC = ROOT / "components" / "sdk" / "docs" / "typedoc.json"
SCHEMA = ROOT / "components" / "controller" / "schema.gql"


def load_typedoc():
    if not TYPEDOC.is_file():
        return None
    with TYPEDOC.open("r", encoding="utf-8") as f:
        return json.load(f)


def load_schema():
    if not SCHEMA.is_file():
        return None
    return SCHEMA.read_text(encoding="utf-8")


def schema_fields(schema, type_name):
    if not schema:
        return set()
    m = re.search(r"type\s+" + re.escape(type_name) + r"\s*\{(.*?)\n\}", schema, re.S)
    if not m:
        return set()
    return set() if not m else set(re.findall(r"^\s{2}([A-Za-z0-9_]+)\s*[(:]", m.group(1), re.M))


def find_child(node, name):
    for child in node.get("children", []):
        if child.get("name") == name:
            return child
    return None


def find_variable(namespace_path, variable_name, node):
    if "children" not in node:
        return None
    for child in node["children"]:
        if child.get("kind") == 4 and namespace_path and child["name"] == namespace_path[0]:
            found = find_variable(namespace_path[1:], variable_name, child)
            if found:
                return found
        if child.get("name") == variable_name and child.get("kind") in (32, 64, 4, 128, 256, 1024, 2097152):
            return child
    return None


def has_typedoc_ref(data, ref):
    if not data:
        return True
    parts = ref.split(".")
    if len(parts) >= 2 and parts[0] in {"Mutations", "Queries", "Classes"}:
        if find_variable(parts[:-1], parts[-1], data):
            return True
        if ref == "Mutations.System.SetWif":
            return bool(find_variable(["Mutations", "System"], "SaveWif", data))
        return False
    # глобальный поиск типов/интерфейсов
    stack = [data]
    while stack:
        node = stack.pop()
        if node.get("name") == ref:
            return True
        stack.extend(node.get("children", []))
        if "type" in node and "declaration" in node["type"]:
            stack.append(node["type"]["declaration"])
    return False


def typedoc_operation_name(data, ref):
    if not data:
        return None
    parts = ref.split(".")
    if len(parts) < 2 or parts[0] not in {"Mutations", "Queries"}:
        return None
    node = find_variable(parts[:-1], parts[-1], data)
    if node and not node.get("children") and ref == "Mutations.System.SetWif":
        node = find_variable(["Mutations", "System"], "SaveWif", data)
    if not node:
        return None
    for child in node.get("children", []):
        if child.get("name") == "name":
            val = (child.get("type") or {}).get("value")
            if isinstance(val, str):
                return val
    return None


APP_SCHEMA_DIR = ROOT / "components" / "docs" / "app-schemas"


def load_app_schema_files():
    manifest_path = APP_SCHEMA_DIR / "manifest.json"
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        result = {}
        for app in manifest.get("apps", []):
            schema = app.get("schema")
            if schema:
                result[app["id"]] = schema
        return result
    return {
        "marketplace": "marketplace.graphql",
        "blagorost": "capital.graphql",
        "edubridge": "edubridge.graphql",
        "ku": "ku.graphql",
        "robot": "autoboard.graphql",
        "chatcoop": "chatcoop.graphql",
    }


APP_SCHEMA_FILES = load_app_schema_files()


def app_schema_ops(app):
    filename = APP_SCHEMA_FILES.get(app)
    if not filename:
        return {"Query": set(), "Mutation": set()}
    path = ROOT / "components" / "docs" / "app-schemas" / filename
    if not path.is_file():
        return {"Query": set(), "Mutation": set()}
    text = path.read_text(encoding="utf-8")
    ops = {"Query": set(), "Mutation": set()}
    for kind in ("Query", "Mutation"):
        m = re.search(r"\btype\s+" + kind + r"\s*\{", text)
        if not m:
            continue
        start = text.index("{", m.start())
        depth = 0
        end = start
        while end < len(text):
            if text.startswith('"""', end):
                end = text.find('"""', end + 3) + 3
                continue
            if text[end] == "{":
                depth += 1
            elif text[end] == "}":
                depth -= 1
                if depth == 0:
                    break
            end += 1
        block = text[start + 1:end]
        ops[kind] = set(re.findall(r"^\s{2}([A-Za-z_][A-Za-z0-9_]*)\s*[(:]", block, re.M))
    return ops


def app_schema_fields(app):
    ops = app_schema_ops(app)
    return ops["Query"] | ops["Mutation"]


def clean_field_ref(ref):
    parts = ref.split(".")
    if len(parts) < 2:
        return None, None
    kind = "Mutation" if parts[0].lower().startswith("mutation") else "Query" if parts[0].lower().startswith("query") else None
    return kind, parts[-1]


def main():
    data = load_typedoc()
    schema = load_schema()
    if data is None:
        print("⚠️ typedoc.json не найден — проверка SDK ссылок пропущена")
    if schema is None:
        print("⚠️ schema.gql не найден — проверка GraphQL ссылок пропущена")

    mutations = schema_fields(schema, "Mutation")
    queries = schema_fields(schema, "Query")

    errors = []
    warnings = []
    pages = 0
    op_refs = set()
    graphql_refs = set()
    app_refs = set()
    app_coverage = {app: set() for app in APP_SCHEMA_FILES}
    coverage = {"Mutation": {}, "Query": {}}

    for path in sorted(DOCS.rglob("*.md")):
        pages += 1
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(ROOT)

        for m in re.finditer(r'\{\{\s*(sdk_operation|sdk_class|sdk_type)\("([^"]+)"', text):
            macro, ref = m.group(1), m.group(2)
            if macro == "sdk_operation":
                op_refs.add(ref)
                if not has_typedoc_ref(data, ref):
                    errors.append(f"{rel}: {macro} — нет в TypeDoc: {ref}")
                parts = ref.split(".")
                if len(parts) >= 2 and parts[0] in {"Mutations", "Queries"}:
                    field = typedoc_operation_name(data, ref)
                    if not field:
                        method = parts[-1]
                        field = method[:1].lower() + method[1:] if method else method
                    kind = "Mutation" if parts[0] == "Mutations" else "Query"
                    fields = mutations if kind == "Mutation" else queries
                    coverage[kind].setdefault(field, set()).add(str(rel))
                    if schema is not None and field not in fields:
                        errors.append(f"{rel}: {macro} — нет поля GraphQL {kind}.{field} для {ref}")
            elif macro == "sdk_class":
                if not has_typedoc_ref(data, ref):
                    errors.append(f"{rel}: {macro} — нет в TypeDoc: {ref}")
            else:
                if not has_typedoc_ref(data, ref):
                    errors.append(f"{rel}: {macro} — нет в TypeDoc: {ref}")

        for m in re.finditer(r'\{\{\s*app_operation\("([^"]+)",\s*"([^"]+)"', text):
            app, op_name = m.group(1), m.group(2)
            app_refs.add(f"{app}.{op_name}")
            if app in app_coverage:
                app_coverage[app].add(op_name)
            fields = app_schema_fields(app)
            if not fields:
                errors.append(f"{rel}: app_operation — нет схемы приложения: {app}")
            elif op_name not in fields:
                errors.append(f"{rel}: app_operation — нет операции в схеме {app}: {op_name}")

        for m in re.finditer(r'\{\{\s*get_sdk_doc\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\)', text):
            ref = ".".join(m.groups())
            op_refs.add(ref)
            if not has_typedoc_ref(data, ref):
                errors.append(f"{rel}: get_sdk_doc — нет в TypeDoc: {ref}")
            parts = ref.split(".")
            if len(parts) >= 2 and parts[0] in {"Mutations", "Queries"}:
                field = typedoc_operation_name(data, ref)
                if field:
                    kind = "Mutation" if parts[0] == "Mutations" else "Query"
                    coverage[kind].setdefault(field, set()).add(str(rel))

        for m in re.finditer(r'\{\{\s*get_graphql_doc\("([^"]+)"\)', text):
            ref = m.group(1)
            graphql_refs.add(ref)
            kind, field = clean_field_ref(ref)
            if kind and schema is not None:
                fields = mutations if kind == "Mutation" else queries
                coverage[kind].setdefault(field, set()).add(str(rel))
                if field not in fields:
                    errors.append(f"{rel}: get_graphql_doc — нет в схеме: {ref}")
            elif not kind:
                warnings.append(f"{rel}: get_graphql_doc — нераспознанный формат: {ref}")

        for m in re.finditer(r'\{\{\s*(get_typedoc_input|get_typedoc_definition)\(', text):
            warnings.append(f"{rel}: старый развёрнутый макрос {m.group(1)} — завернуть в sdk_operation/sdk_type")

        for m in re.finditer(r'\{\{\s*get_sdk_doc\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\)', text):
            # таблица реестра шаблонов использует get_sdk_doc как ссылку — допустимо
            pass

    print(f"Страниц проверено: {pages}")
    print(f"Ссылок SDK в документации: {len(op_refs)}")
    print(f"Ссылок GraphQL в документации: {len(graphql_refs)}")
    print(f"Операций приложений в документации: {len(app_refs)}")
    uncovered_m = sorted(mutations - set(coverage["Mutation"]))
    uncovered_q = sorted(queries - set(coverage["Query"]))
    print(f"Ошибок: {len(errors)}, предупреждений: {len(warnings)}")
    print(f"Покрыто в документации: Query {len(set(queries) & set(coverage['Query']))}/{len(queries)}, Mutation {len(set(mutations) & set(coverage['Mutation']))}/{len(mutations)}")
    app_totals = {}
    for app in APP_SCHEMA_FILES:
        ops = app_schema_ops(app)
        total = len(ops["Query"] | ops["Mutation"])
        covered = len(set(ops["Query"] | ops["Mutation"]) & app_coverage[app])
        app_totals[app] = (covered, total)
        print(f"Приложение {app}: {covered}/{total}")
    if "--write-coverage" in sys.argv:
        out_path = Path(sys.argv[sys.argv.index("--write-coverage") + 1])
        lines = ["# 99D-1 — Покрытие операций GraphQL технической документацией", "",
                 "Сформировано `components/docs/check_docs_refs.py`. Столбец «Страницы» — где операция упомянута макросами документации.", "",
                 "## Покрытие операций приложений", "",
                 "| Приложение | Покрыто | Всего |", "| --- | --- | --- |"]
        for app, (covered, total) in app_totals.items():
            lines.append(f"| `{app}` | {covered} | {total} |")
        lines += ["", "## Не упомянутые операции приложений", ""]
        for app in APP_SCHEMA_FILES:
            ops = app_schema_ops(app)
            missing = sorted((ops["Query"] | ops["Mutation"]) - app_coverage[app])
            if missing:
                lines.append(f"### {app}")
                lines.append("")
                for n in missing:
                    lines.append(f"- `{app}.{n}`")
                lines.append("")
        lines += ["## Не упомянутые запросы", ""]
        for n in uncovered_q:
            lines.append(f"- `Query.{n}`")
        lines += ["", "## Не упомянутые мутации", ""]
        for n in uncovered_m:
            lines.append(f"- `Mutation.{n}`")
        lines += ["", "## Таблица операций", "", "| Операция | Страницы |", "| --- | --- |"]
        for kind, names in [("Query", sorted(queries)), ("Mutation", sorted(mutations))]:
            for n in names:
                pages_list = sorted(coverage[kind].get(n, []))
                lines.append(f"| `{kind}.{n}` | {', '.join(pages_list) if pages_list else '—'} |")
        out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"Таблица покрытия записана: {out_path}")
    for e in errors:
        print("ERROR:", e)
    for w in warnings:
        print("WARN:", w)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
