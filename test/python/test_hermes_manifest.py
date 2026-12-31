import unittest
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None

from hermes import plugin

ROOT_DIR = Path(__file__).resolve().parents[2]
HERMES_DIR = ROOT_DIR / "hermes"


class TestHermesManifest(unittest.TestCase):
    def test_manifest_structure_and_sdk_alignment(self):
        manifest_path = HERMES_DIR / "plugin.yaml"
        self.assertTrue(manifest_path.exists(), "hermes/plugin.yaml must exist")
        content = manifest_path.read_text(encoding="utf-8")

        if yaml:
            data = yaml.safe_load(content)
        else:
            data = {}
            for line in content.splitlines():
                line = line.strip()
                if line.startswith("name:"):
                    data["name"] = line.split(":", 1)[1].strip()
                elif line.startswith("manifest_version:"):
                    data["manifest_version"] = int(line.split(":", 1)[1].strip())
                elif line.startswith("requires_hermes:"):
                    data["requires_hermes"] = line.split(":", 1)[1].strip().strip("'\"")
            data["provides_tools"] = [
                tool.strip().replace("- ", "")
                for tool in content.split("provides_tools:")[1].split("provides_hooks:")[0].splitlines()
                if tool.strip().startswith("- ")
            ]
            data["provides_hooks"] = [
                hook.strip().replace("- ", "")
                for hook in content.split("provides_hooks:")[1].splitlines()
                if hook.strip().startswith("- ")
            ]

        self.assertEqual(data.get("name"), "apple-doc-plugin")
        self.assertEqual(data.get("manifest_version"), 2)
        self.assertEqual(data.get("requires_hermes"), ">=1.1.0")
        self.assertNotIn("external_dependencies", data)
        if yaml:
            opt_env = data.get("optional_env") or []
            opt_names = [e["name"] if isinstance(e, dict) else e for e in opt_env]
            self.assertIn("GEMINI_API_KEY", opt_names)

        decls = plugin.declarations()
        self.assertEqual(sorted(data.get("provides_tools", [])), sorted(decls["provides_tools"]))
        self.assertEqual(sorted(data.get("provides_hooks", [])), sorted(decls["provides_hooks"]))

    def test_hermes_subdir_is_self_contained_and_excludes_other_launchers(self):
        import json

        manifest_file = HERMES_DIR / "data" / "corpus.manifest.json"
        self.assertTrue(manifest_file.is_file())
        self.assertFalse(
            (HERMES_DIR / "data" / "apple-docs.db").exists(),
            "hermes/data must ship plain-text .jsonl.gz shards, never binary apple-docs.db",
        )
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        self.assertEqual(manifest.get("formatVersion"), 1)
        shards = manifest.get("shards") or []
        self.assertGreaterEqual(len(shards), 1)
        for shard in shards:
            shard_path = HERMES_DIR / "data" / shard["file"]
            self.assertTrue(shard_path.is_file(), f"Missing shard {shard['file']}")
            self.assertLess(
                shard_path.stat().st_size,
                1024 * 1024,
                f"Shard {shard['file']} must stay under Hermes 1024 KB single-file limit",
            )
        self.assertTrue((HERMES_DIR / "desktop" / "plugin.js").is_file())
        self.assertTrue((HERMES_DIR / "dashboard" / "plugin_api.py").is_file())
        self.assertTrue((HERMES_DIR / "dashboard" / "manifest.json").is_file())
        self.assertTrue((HERMES_DIR / "skills" / "apple-docs" / "SKILL.md").is_file())
        self.assertEqual(
            (HERMES_DIR / "skills" / "apple-docs" / "SKILL.md").read_text(encoding="utf-8"),
            (ROOT_DIR / "skills" / "apple-docs" / "SKILL.md").read_text(encoding="utf-8"),
            "hermes/skills/apple-docs/SKILL.md must stay in sync with root skills/apple-docs/SKILL.md",
        )
        for excluded in ("plugin.json", "mcp_config.json", "package.json", "bin", "hermes_bridge.py"):
            self.assertFalse(
                (HERMES_DIR / excluded).exists(),
                f"hermes/ subdir must exclude non-Hermes launcher artifact: {excluded}",
            )

    def test_manifests_do_not_claim_unpopulated_multimodal_previews(self):
        yaml_text = (HERMES_DIR / "plugin.yaml").read_text(encoding="utf-8")
        json_text = (ROOT_DIR / "plugin.json").read_text(encoding="utf-8")
        self.assertNotIn("multimodal UI layout previews", yaml_text)
        self.assertNotIn("multimodal UI layout previews", json_text)


if __name__ == "__main__":
    unittest.main()
