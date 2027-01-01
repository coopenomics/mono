#!/usr/bin/env python3
"""Храповик состава GraphQL-схемы и документации приложений.

Проверяет манифест `components/docs/app-schemas/manifest.json`:
- снимки схем всех приложений на месте и не пусты;
- число запросов/мутиций ядра и каждого приложения не меньше baseline;
- все корневые поля снимка приложения имеют ожидаемый префикс;
- документированные приложения имеют страницы и не меньше baseline
  операций, упомянутых макросом `app_operation`;
- по желанию сверяет префиксы операций с живым GraphQL на testnet и ловит
  приложения, которых ещё нет в манифесте.

`--raise-baseline` поднимает пороги манифеста до текущих значений (только вверх).
"""
import argparse
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TESTNET_URL = "https://testnet.coopenomics.world/backend/v1/graphql"


def mask_graphql(text):
    out = list(text)
    n = len(text)
    i = 0
    while i < n:
        if text.startswith('"""', i):
            j = text.find('"""', i + 3)
            j = n if j < 0 else j + 3
            for k in range(i, min(j, n)):
                if out[k] != "\n":
                    out[k] = " "
            i = j
            continue
        if text[i] == '"':
            j = i + 1
            while j < n:
                if text[j] == "\\":
                    j += 2
                    continue
                if text[j] == '"':
                    j += 1
                    break
                j += 1
            for k in range(i, min(j, n)):
                if out[k] != "\n":
                    out[k] = " "
            i = j
            continue
        if text[i] == "#":
            j = text.find("\n", i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = " "
            i = j
            continue
        i += 1
    return "".join(out)


def root_fields(text, kind):
    if not text:
        return set()
    masked = mask_graphql(text)
    m = re.search(r"(?m)^[ \t]*(?:extend[ \t]+)?type[ \t]+" + kind + r"[ \t]*\{", masked)
    if not m:
        return set()
    start = text.index("{", m.start())
    depth = 0
    end = start
    while end < len(text):
        if text.startswith('"""', end):
            nxt = text.find('"""', end + 3)
            if nxt < 0:
                break
            end = nxt + 3
            continue
        if text[end] == '"':
            end += 1
            while end < len(text):
                if text[end] == "\\":
                    end += 2
                    continue
                if text[end] == '"':
                    end += 1
                    break
                end += 1
            continue
        if text[end] == "#":
            nl = text.find("\n", end)
            end = len(text) if nl < 0 else nl
            continue
        if text[end] == "{":
            depth += 1
        elif text[end] == "}":
            depth -= 1
            if depth == 0:
                break
        end += 1
    block = text[start + 1:end]
    return set(re.findall(r"^[ \t]{2}([A-Za-z_][A-Za-z0-9_]*)[ \t]*(?=[(:])", block, re.M))

def app_operation_refs(docs_dir):
    refs = {}
    if not docs_dir.is_dir():
        return refs
    for path in sorted(docs_dir.rglob("*.md")):
        text = path.read_text(encoding="utf-8")
        for m in re.finditer(r'\{\{\s*app_operation\("([^"]+)",\s*"([^"]+)"', text):
            refs.setdefault(m.group(1), set()).add(m.group(2))
    return refs


def docs_path_exists(docs_dir, rel):
    return (docs_dir / rel).exists()


def raise_baseline(manifest, counts):
    changed = False
    core = manifest.setdefault("core", {})
    cq, cm = counts["core"]["Query"], counts["core"]["Mutation"]
    if cq > int(core.get("min_queries", 0)):
        core["min_queries"] = cq
        changed = True
    if cm > int(core.get("min_mutations", 0)):
        core["min_mutations"] = cm
        changed = True
    for app in manifest.get("apps", []):
        c = counts["apps"].get(app["id"])
        if not c:
            continue
        if c["Query"] > int(app.get("min_queries", 0)):
            app["min_queries"] = c["Query"]
            changed = True
        if c["Mutation"] > int(app.get("min_mutations", 0)):
            app["min_mutations"] = c["Mutation"]
            changed = True
        if c["documented"] > int(app.get("min_documented", 0)):
            app["min_documented"] = c["documented"]
            changed = True
    return changed


def _post_introspection(url):
    query = "{__schema{queryType{fields{name}} mutationType{fields{name}}}}"
    req = urllib.request.Request(
        url,
        data=json.dumps({"query": query}).encode("utf-8"),
        headers={"content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def check(root=ROOT, check_testnet=None, do_raise=False, out=sys.stdout):
    root = Path(root)
    docs_dir = root / "components" / "docs" / "docs" / "new"
    schemas_dir = root / "components" / "docs" / "app-schemas"
    manifest_path = schemas_dir / "manifest.json"
    core_path = root / "components" / "controller" / "schema.gql"

    errors = []
    warnings = []
    notes = []
    if not manifest_path.is_file():
        errors.append(f"нет манифеста приложений: {manifest_path}")
        return errors, warnings, notes
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as e:
        errors.append(f"манифест не читается: {e}")
        return errors, warnings, notes

    core_text = core_path.read_text(encoding="utf-8") if core_path.is_file() else ""
    core_q = root_fields(core_text, "Query")
    core_m = root_fields(core_text, "Mutation")
    counts = {"core": {"Query": len(core_q), "Mutation": len(core_m)}, "apps": {}}
    core_cfg = manifest.get("core", {})
    min_q, min_m = int(core_cfg.get("min_queries", 0)), int(core_cfg.get("min_mutations", 0))
    if not core_text:
        warnings.append(
            "схема ядра не сгенерирована — количественный храповик ядра пропущен "
            "(в docs-CI он проверяется после generate-schema; локально: pnpm -F @coopenomics/controller run generate-schema)"
        )
    else:
        if len(core_q) < min_q:
            errors.append(f"храповик ядра: Query {len(core_q)} < baseline {min_q}")
        if len(core_m) < min_m:
            errors.append(f"храповик ядра: Mutation {len(core_m)} < baseline {min_m}")
        if len(core_q) > min_q or len(core_m) > min_m:
            notes.append(f"ядро выросло: Query {len(core_q)}/{min_q}, Mutation {len(core_m)}/{min_m} — можно поднять baseline")
        notes.append(f"Ядро: Query {len(core_q)}/{min_q}, Mutation {len(core_m)}/{min_m}")

    doc_refs = app_operation_refs(docs_dir)
    known_roots = {("Query", n) for n in core_q} | {("Mutation", n) for n in core_m}
    # Операции, снятые с dev, но ещё не раскатанные на testnet до ближайшего
    # релиза. После релиза testnet они пропадут из его интроспекции — список
    # можно очистить, он ничего не разрешает в схеме ядра и приложений.
    retired_roots = set()
    for ref in manifest.get("retired_operations", []):
        kind, _, name = str(ref).partition(".")
        if kind in ("Query", "Mutation") and name:
            retired_roots.add((kind, name))

    for app in manifest.get("apps", []):
        app_id = app["id"]
        schema_name = app.get("schema")
        ops = {"Query": set(), "Mutation": set()}
        if schema_name:
            schema_path = schemas_dir / schema_name
            if not schema_path.is_file() or not schema_path.read_text(encoding="utf-8").strip():
                errors.append(f"{app_id}: нет снимка схемы {schema_name}")
            else:
                text = schema_path.read_text(encoding="utf-8")
                ops["Query"] = root_fields(text, "Query")
                ops["Mutation"] = root_fields(text, "Mutation")
                prefix = app.get("prefix")
                all_fields = ops["Query"] | ops["Mutation"]
                if prefix:
                    bad = sorted(f for f in all_fields if not f.startswith(prefix))
                    if bad:
                        errors.append(
                            f"{app_id}: поля без префикса {prefix}: {', '.join(bad[:8])}"
                            + ("…" if len(bad) > 8 else "")
                        )
                for kind in ("Query", "Mutation"):
                    for field in ops[kind]:
                        known_roots.add((kind, field))
                min_aq, min_am = int(app.get("min_queries", 0)), int(app.get("min_mutations", 0))
                if len(ops["Query"]) < min_aq:
                    errors.append(f"{app_id}: Query {len(ops['Query'])} < baseline {min_aq}")
                if len(ops["Mutation"]) < min_am:
                    errors.append(f"{app_id}: Mutation {len(ops['Mutation'])} < baseline {min_am}")
                if len(ops["Query"]) > min_aq or len(ops["Mutation"]) > min_am:
                    notes.append(
                        f"{app_id} вырос: Query {len(ops['Query'])}/{min_aq}, Mutation {len(ops['Mutation'])}/{min_am} — можно поднять baseline"
                    )
                testnet_note = f"{app_id}: Query {len(ops['Query'])}/{min_aq}, Mutation {len(ops['Mutation'])}/{min_am}"
                notes.append(testnet_note)
            sdk_name = app.get("sdk")
            if sdk_name and not (schemas_dir / sdk_name).is_file():
                errors.append(f"{app_id}: нет карты SDK {sdk_name}")
        elif app.get("documented"):
            notes.append(f"{app_id}: без собственной subgraph-схемы (операции ядра)")

        docs = app.get("docs") or []
        documented = bool(app.get("documented"))
        if documented:
            if not docs:
                errors.append(f"{app_id}: отмечено как документированное, но не указаны docs в манифесте")
            for rel in docs:
                if not docs_path_exists(docs_dir, rel):
                    errors.append(f"{app_id}: нет страницы документации {rel}")
        elif not docs:
            warnings.append(f"{app_id}: схема есть, но документация приложения ещё не заведена (manifest.documented=false)")

        app_fields = ops["Query"] | ops["Mutation"]
        covered = len(app_fields & doc_refs.get(app_id, set()))
        counts["apps"][app_id] = {
            "Query": len(ops["Query"]),
            "Mutation": len(ops["Mutation"]),
            "documented": covered,
        }
        min_doc = int(app.get("min_documented", 0))
        if covered < min_doc:
            errors.append(f"{app_id}: документация покрывает {covered} < baseline {min_doc}")
        if covered > min_doc:
            notes.append(f"{app_id} покрытие выросло: {covered}/{len(app_fields)} против baseline {min_doc}")
        if app_fields:
            notes.append(f"Документация {app_id}: {covered}/{len(app_fields)}")

    unknown_doc_apps = sorted(set(doc_refs) - {a["id"] for a in manifest.get("apps", [])})
    for app_id in unknown_doc_apps:
        errors.append(f"app_operation ссылается на приложение {app_id}, которого нет в manifest.json")

    if check_testnet:
        url = check_testnet if isinstance(check_testnet, str) else TESTNET_URL
        try:
            payload = _post_introspection(url)
            schema = (payload.get("data") or {}).get("__schema") or {}
            tq = {f["name"] for f in (schema.get("queryType") or {}).get("fields") or []}
            tm = {f["name"] for f in (schema.get("mutationType") or {}).get("fields") or []}
            unknown = []
            for kind, names in (("Query", tq), ("Mutation", tm)):
                for n in sorted(names):
                    if (kind, n) not in known_roots and (kind, n) not in retired_roots:
                        unknown.append(f"{kind}.{n}")
            if unknown:
                errors.append(
                    f"testnet: {len(unknown)} операций нет ни в ядре, ни в снимках приложений манифеста — "
                    f"похоже на забытое приложение или устаревший снимок: {', '.join(unknown[:20])}"
                    + ("…" if len(unknown) > 20 else "")
                )
            notes.append(f"testnet {url}: Query {len(tq)}, Mutation {len(tm)}, неизвестных манифесту {len(unknown)}")
        except Exception as e:
            warnings.append(f"testnet {url} недоступен — сверка с живой схемой пропущена: {e}")

    if do_raise:
        if raise_baseline(manifest, counts):
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            notes.append("baseline манифеста поднят до текущих значений")
        else:
            notes.append("baseline манифеста уже актуален")

    for n in notes:
        print(n, file=out)
    for w in warnings:
        print("WARN:", w, file=out)
    for e in errors:
        print("ERROR:", e, file=out)
    return errors, warnings, notes


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=str(ROOT))
    parser.add_argument("--check-testnet", nargs="?", const=TESTNET_URL, default=None)
    parser.add_argument("--raise-baseline", action="store_true")
    args = parser.parse_args()
    errors, _warnings, _notes = check(
        root=args.root,
        check_testnet=args.check_testnet,
        do_raise=args.raise_baseline,
    )
    print(f"Ошибок: {len(errors)}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
