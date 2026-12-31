import re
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

        hermes_skill_dir = HERMES_DIR / "skills" / "apple-docs"
        root_skill_dir = ROOT_DIR / "skills" / "apple-docs"
        hermes_skill_path = hermes_skill_dir / "SKILL.md"
        root_skill_path = root_skill_dir / "SKILL.md"

        self.assertTrue(hermes_skill_path.is_file())
        self.assertFalse(
            hermes_skill_path.is_symlink(),
            "hermes/skills/apple-docs/SKILL.md must be a real file, not a symlink",
        )
        hermes_skill_text = hermes_skill_path.read_text(encoding="utf-8")
        self.assertEqual(
            hermes_skill_text,
            root_skill_path.read_text(encoding="utf-8"),
            "hermes/skills/apple-docs/SKILL.md must stay in sync with root skills/apple-docs/SKILL.md",
        )

        # Every relative (references/...) link in SKILL.md must exist inside hermes/skills/apple-docs/
        # as a real file (no symlinks, no path escape) and match skills/apple-docs/references/* byte-for-byte.
        hermes_refs_dir = hermes_skill_dir / "references"
        root_refs_dir = root_skill_dir / "references"
        self.assertTrue(hermes_refs_dir.is_dir(), "hermes/skills/apple-docs/references/ must exist")
        self.assertFalse(
            hermes_refs_dir.is_symlink(),
            "hermes/skills/apple-docs/references/ must be a real directory, not a symlink",
        )

        linked_refs = sorted(
            set(re.findall(r"\[[^\]]+\]\((references/[^)#\s]+)(?:#[^)]+)?\)", hermes_skill_text))
        )
        self.assertTrue(linked_refs, "hermes/skills/apple-docs/SKILL.md must link reference guides")
        for expected in (
            "references/modern-apis.md",
            "references/migration.md",
            "references/quick-starts.md",
        ):
            self.assertIn(expected, linked_refs)

        hermes_skill_root_resolved = hermes_skill_dir.resolve()
        for rel_ref in linked_refs:
            hermes_ref_path = hermes_skill_dir / rel_ref
            root_ref_path = root_skill_dir / rel_ref
            self.assertTrue(
                hermes_ref_path.resolve().is_relative_to(hermes_skill_root_resolved),
                f"Reference link escapes hermes/skills/apple-docs/: {rel_ref}",
            )
            self.assertTrue(hermes_ref_path.is_file(), f"Missing Hermes skill reference: {rel_ref}")
            self.assertFalse(
                hermes_ref_path.is_symlink(),
                f"Hermes skill reference must not be a symlink: {rel_ref}",
            )
            self.assertEqual(
                hermes_ref_path.read_bytes(),
                root_ref_path.read_bytes(),
                f"Hermes skill reference out of sync with root: {rel_ref}",
            )

        # Also ensure every reference file in root skills/apple-docs/references/ is mirrored in hermes/
        root_ref_files = sorted(p.name for p in root_refs_dir.iterdir() if p.is_file())
        hermes_ref_files = sorted(p.name for p in hermes_refs_dir.iterdir() if p.is_file())
        self.assertEqual(hermes_ref_files, root_ref_files)
        for name in root_ref_files:
            hermes_file = hermes_refs_dir / name
            self.assertFalse(hermes_file.is_symlink(), f"Symlink forbidden in hermes/: {name}")
            self.assertEqual(
                hermes_file.read_bytes(),
                (root_refs_dir / name).read_bytes(),
                f"hermes/skills/apple-docs/references/{name} must match root byte-for-byte",
            )

        for excluded in (
            "plugin.json",
            "mcp_config.json",
            "package.json",
            "bin",
            "agents",
            "rules",
            "hermes_bridge.py",
        ):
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
