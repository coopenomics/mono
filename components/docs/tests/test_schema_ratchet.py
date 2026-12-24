import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "components" / "docs" / "check_schema_ratchet.py"


def make_fixture(tmp: Path):
    (tmp / "components" / "controller").mkdir(parents=True)
    (tmp / "components" / "docs" / "app-schemas").mkdir(parents=True)
    (tmp / "components" / "docs" / "docs" / "new").mkdir(parents=True)
    (tmp / "components" / "controller" / "schema.gql").write_text(
        "type Query {\n  coreA: String\n  coreB: String\n}\n\ntype Mutation {\n  coreC: String\n}\n",
        encoding="utf-8",
    )
    manifest = {
        "version": 1,
        "core": {"min_queries": 2, "min_mutations": 1},
        "apps": [
            {
                "id": "demo",
                "package": "@voskhod/demo",
                "prefix": "demo",
                "schema": "demo.graphql",
                "sdk": None,
                "docs": ["demo"],
                "documented": True,
                "min_queries": 1,
                "min_mutations": 1,
                "min_documented": 2,
            }
        ],
    }
    (tmp / "components" / "docs" / "app-schemas" / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (tmp / "components" / "docs" / "app-schemas" / "demo.graphql").write_text(
        "type Query {\n  demoOne: String\n}\n\ntype Mutation {\n  demoTwo: String\n}\n",
        encoding="utf-8",
    )
    (tmp / "components" / "docs" / "docs" / "new" / "demo").mkdir()
    (tmp / "components" / "docs" / "docs" / "new" / "demo" / "index.md").write_text(
        '{{ app_operation("demo", "demoOne", "Раз") }}\n\n{{ app_operation("demo", "demoTwo", "Два") }}\n',
        encoding="utf-8",
    )


def run_ratchet(root: Path, *extra):
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--root", str(root), *extra],
        text=True,
        capture_output=True,
    )


class SchemaRatchetTest(unittest.TestCase):
    def test_good_fixture(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            res = run_ratchet(root)
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            self.assertIn("Ядро: Query 2/2, Mutation 1/1", res.stdout)

    def test_count_drop_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            (root / "components" / "docs" / "app-schemas" / "demo.graphql").write_text(
                "type Query {\n  demoOne: String\n}\n\ntype Mutation {\n}\n", encoding="utf-8"
            )
            res = run_ratchet(root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("demo: Mutation 0 < baseline 1", res.stdout)

    def test_missing_schema_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            (root / "components" / "docs" / "app-schemas" / "demo.graphql").unlink()
            res = run_ratchet(root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("нет снимка схемы", res.stdout)

    def test_missing_docs_coverage_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            (root / "components" / "docs" / "docs" / "new" / "demo" / "index.md").write_text(
                '{{ app_operation("demo", "demoOne", "Раз") }}\n', encoding="utf-8"
            )
            res = run_ratchet(root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("документация покрывает 1 < baseline 2", res.stdout)

    def test_wrong_prefix_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            schema = root / "components" / "docs" / "app-schemas" / "demo.graphql"
            schema.write_text(schema.read_text(encoding="utf-8") + "\ntype Other { x: String }\n", encoding="utf-8")
            # поле без префикса в корне
            schema.write_text(
                "type Query {\n  demoOne: String\n  strayField: String\n}\n\ntype Mutation {\n  demoTwo: String\n}\n",
                encoding="utf-8",
            )
            res = run_ratchet(root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("поля без префикса demo: strayField", res.stdout)

    def test_unknown_app_operation_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            p = root / "components" / "docs" / "docs" / "new" / "demo" / "index.md"
            p.write_text(p.read_text(encoding="utf-8") + '\n{{ app_operation("unknown", "x") }}\n', encoding="utf-8")
            res = run_ratchet(root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("которого нет в manifest.json", res.stdout)

    def test_raise_baseline_only_grows(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            schema = root / "components" / "docs" / "app-schemas" / "demo.graphql"
            schema.write_text(
                "type Query {\n  demoOne: String\n  demoThree: String\n}\n\ntype Mutation {\n  demoTwo: String\n}\n",
                encoding="utf-8",
            )
            res = run_ratchet(root, "--raise-baseline")
            self.assertEqual(res.returncode, 0, res.stdout)
            manifest = json.loads((root / "components" / "docs" / "app-schemas" / "manifest.json").read_text())
            self.assertEqual(manifest["apps"][0]["min_queries"], 2)
            # уменьшение после поднятия baseline — ошибка
            schema.write_text(
                "type Query {\n  demoOne: String\n}\n\ntype Mutation {\n  demoTwo: String\n}\n",
                encoding="utf-8",
            )
            res2 = run_ratchet(root)
            self.assertNotEqual(res2.returncode, 0)
            self.assertIn("demo: Query 1 < baseline 2", res2.stdout)


class CombinedSchemaTest(unittest.TestCase):
    def test_build_combined_schema(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_fixture(root)
            out_sdl = root / "combined.graphql"
            out_graphql = root / "docs" / "graphql" / "schema.graphql"
            out_intro = root / "docs" / "graphql" / "introspection.json"
            script = ROOT / "components" / "docs" / "build_combined_schema.mjs"
            res = subprocess.run(
                [
                    "node",
                    str(script),
                    "--core", str(root / "components" / "controller" / "schema.gql"),
                    "--manifest", str(root / "components" / "docs" / "app-schemas" / "manifest.json"),
                    "--out-sdl", str(out_sdl),
                    "--out-graphql-sdl", str(out_graphql),
                    "--out-introspection", str(out_intro),
                ],
                text=True,
                capture_output=True,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            self.assertIn("Query 3, Mutation 2", res.stdout)
            self.assertIn("demoOne", out_sdl.read_text(encoding="utf-8"))
            self.assertIn("coreA", out_sdl.read_text(encoding="utf-8"))
            introspection = json.loads(out_intro.read_text(encoding="utf-8"))
            self.assertIn("__schema", introspection)
            self.assertTrue(out_graphql.is_file())


class SandboxPageTest(unittest.TestCase):
    def test_sandbox_assets_present(self):
        base = ROOT / "components" / "docs" / "docs" / "graphql" / "sandbox"
        self.assertTrue((base / "index.html").is_file())
        self.assertTrue((base / "app.js").is_file())
        self.assertTrue((base / "app.css").is_file())
        html = (base / "index.html").read_text(encoding="utf-8")
        self.assertIn("app.js", html)
        js = (base / "app.js").read_text(encoding="utf-8")
        self.assertIn("https://testnet.coopenomics.world/backend/v1/graphql", js)
        self.assertIn("introspection.json", js)


class GoldenAssetsTest(unittest.TestCase):
    def test_golden_check_and_update(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            assets = root / "docs" / "assets" / "new" / "demo"
            assets.mkdir(parents=True)
            png = assets / "01-frame.png"
            png.write_bytes(b"golden-one")
            manifest = root / "golden-assets.json"
            script = ROOT / "components" / "docs-harness" / "bin" / "golden.mjs"
            res = subprocess.run(
                ["node", str(script), "--update", f"--docs-root={root / 'docs'}", f"--manifest={manifest}"],
                text=True,
                capture_output=True,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            data = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertIn("assets/new/demo/01-frame.png", data["assets"])

            res = subprocess.run(
                ["node", str(script), "--check", f"--docs-root={root / 'docs'}", f"--manifest={manifest}"],
                text=True,
                capture_output=True,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

            png.write_bytes(b"golden-two")
            res = subprocess.run(
                ["node", str(script), "--check", f"--docs-root={root / 'docs'}", f"--manifest={manifest}"],
                text=True,
                capture_output=True,
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("изменён эталон", res.stdout)

            res = subprocess.run(
                ["node", str(script), "--update", f"--docs-root={root / 'docs'}", f"--manifest={manifest}"],
                text=True,
                capture_output=True,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            res = subprocess.run(
                ["node", str(script), "--check", f"--docs-root={root / 'docs'}", f"--manifest={manifest}"],
                text=True,
                capture_output=True,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)


if __name__ == "__main__":
    unittest.main()
