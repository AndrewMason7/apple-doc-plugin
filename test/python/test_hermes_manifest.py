import unittest
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None

from bridges.hermes import plugin


class TestHermesManifest(unittest.TestCase):
    def test_manifest_structure_and_sdk_alignment(self):
        manifest_path = Path(__file__).resolve().parent.parent.parent / "plugin.yaml"
        self.assertTrue(manifest_path.exists(), "plugin.yaml must exist")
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

        decls = plugin.declarations()
        self.assertEqual(sorted(data.get("provides_tools", [])), sorted(decls["provides_tools"]))
        self.assertEqual(sorted(data.get("provides_hooks", [])), sorted(decls["provides_hooks"]))
        self.assertIn("node", content)

    def test_manifests_do_not_claim_unpopulated_multimodal_previews(self):
        root = Path(__file__).resolve().parent.parent.parent
        yaml_text = (root / "plugin.yaml").read_text(encoding="utf-8")
        json_text = (root / "plugin.json").read_text(encoding="utf-8")
        self.assertNotIn("multimodal UI layout previews", yaml_text)
        self.assertNotIn("multimodal UI layout previews", json_text)


if __name__ == "__main__":
    unittest.main()
