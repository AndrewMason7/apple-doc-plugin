import unittest
from pathlib import Path

from hermes_sdk import Plugin
from hermes_sdk.providers import ContextReferenceProvider
from hermes_sdk.testing import FakeServices, TestHost

from hermes import plugin

ROOT_DIR = Path(__file__).resolve().parents[2]
HERMES_DIR = ROOT_DIR / "hermes"


class TestHermesRegistration(unittest.TestCase):
    def test_root_exports_hermes_sdk_plugin(self):
        self.assertIsInstance(plugin, Plugin)
        decls = plugin.declarations()
        expected_tools = {
            "search_symbols",
            "semantic_search",
            "get_documentation",
            "discover_technologies",
            "get_version",
            "index_info",
        }
        self.assertEqual(set(decls["provides_tools"]), expected_tools)
        self.assertEqual(decls["provides_hooks"], ["transform_terminal_output"])

    def test_all_tools_preserve_apple_docs_toolset(self):
        self.assertEqual(len(plugin.tools), 6)
        for tool in plugin.tools:
            self.assertEqual(tool.toolset, "apple_docs")

    def test_exposes_bundled_skill_prompt_section_commands_and_context_ref(self):
        skill_exts = [ext for ext in plugin.extensions if type(ext).__name__ == "Skill"]
        self.assertEqual(len(skill_exts), 1)
        skill = skill_exts[0]
        self.assertEqual(skill.name, "apple-docs")
        self.assertEqual(str(skill.path), "skills/apple-docs/SKILL.md")
        self.assertTrue((HERMES_DIR / skill.path).is_file())
        self.assertGreater(len(skill.description), 10)

        slash_exts = [ext for ext in plugin.extensions if type(ext).__name__ == "SlashCommand"]
        self.assertEqual([c.name for c in slash_exts], ["apple-docs"])

        cli_exts = [ext for ext in plugin.extensions if type(ext).__name__ == "CliCommand"]
        cli_names = {c.name for c in cli_exts}
        self.assertEqual(
            cli_names,
            {
                "apple-docs demo",
                "apple-docs status",
                "apple-docs search",
                "apple-docs idiom",
                "apple-docs doc",
                "apple-docs vectors",
            },
        )

        prompt_surfaces = [s for s in plugin.surfaces if getattr(s, "id", None) == "apple-docs-directives"]
        self.assertEqual(len(prompt_surfaces), 1)
        self.assertEqual(prompt_surfaces[0].max_chars, 600)

        factories = plugin.provider_factories
        self.assertEqual(len(factories), 1)
        provider = factories[0](FakeServices().to_services())
        self.assertIsInstance(provider, ContextReferenceProvider)
        self.assertEqual(provider.prefix, "apple")

    def test_testhost_activation_and_cleanup_lifecycle(self):
        with TestHost(plugin, services=FakeServices(), plugin_id="apple-doc-plugin") as host:
            for name in plugin.declarations()["provides_tools"]:
                self.assertTrue(host.is_tool_available(name))
        self.assertTrue(host.disposed)


if __name__ == "__main__":
    unittest.main()
