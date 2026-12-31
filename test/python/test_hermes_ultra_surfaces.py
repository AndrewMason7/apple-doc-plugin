import asyncio
import importlib.util
import json
import unittest
from pathlib import Path

from hermes_sdk import terminal
from hermes_sdk.hooks import TerminalOutput
from hermes_sdk.providers import ContextReferenceProvider
from hermes_sdk.testing import FakeServices, TestHost

from bridges.hermes import plugin
from bridges.hermes.native_engine import get_native_engine

ROOT_DIR = Path(__file__).resolve().parents[2]


class TestHermesUltraSurfaces(unittest.TestCase):
    def setUp(self):
        self.engine = get_native_engine()

    def test_native_engine_index_stats(self):
        stats = self.engine.get_index_stats()
        self.assertTrue(stats["ok"])
        self.assertGreaterEqual(stats["symbolCount"], 95000)
        self.assertGreaterEqual(stats["frameworkCount"], 20)

    def test_wildcard_and_idiom_rrf_search(self):
        wc = self.engine.search_symbols_data("Navigation*View", framework="SwiftUI", max_results=10)
        titles = [r["title"] for r in wc["results"]]
        self.assertIn("NavigationSplitView", titles)

        idiom = self.engine.semantic_search_data("React useEffect equivalent", framework="SwiftUI", max_results=6)
        self.assertTrue(idiom["expansion"]["hasExpansion"])
        joined = "\n".join(r["title"] for r in idiom["results"])
        self.assertTrue("task" in joined or "onAppear" in joined)

        beh = self.engine.semantic_search_data("prevent sheet swipe dismiss", framework="SwiftUI", max_results=5)
        beh_titles = "\n".join(r["title"] for r in beh["results"])
        self.assertIn("interactiveDismissDisabled", beh_titles)

    def test_compiler_diagnostic_hook_behavior(self):
        err_out = (
            "ContentView.swift:10:5: warning: 'NavigationView' was deprecated in iOS 16.0\n"
            "ContentView.swift:14:8: error: value of type 'View' has no member 'navigationBarItems'\n"
        )

        with TestHost(plugin, services=FakeServices(), plugin_id="apple-doc-plugin") as host:
            # 1. Non-zero swift build with deprecated symbols gets grounded
            results = host.fire_hook(
                terminal.transform_output,
                TerminalOutput(command="swift build", output=err_out, returncode=1),
            )
            self.assertEqual(len(results), 1)
            transformed = results[0]
            self.assertIsNotNone(transformed)
            text = transformed if isinstance(transformed, str) else getattr(transformed, "text", str(transformed))
            self.assertIn("[Apple DocC Grounding", text)
            self.assertIn("NavigationStack", text)
            self.assertIn("ToolbarItem", text)

            # 2. Successful build (returncode=0) is untouched
            ok_results = host.fire_hook(
                terminal.transform_output,
                TerminalOutput(command="swift build", output="Build complete!", returncode=0),
            )
            self.assertEqual(ok_results, [None])

            # 3. Unrelated command is untouched
            unrelated = host.fire_hook(
                terminal.transform_output,
                TerminalOutput(command="pytest -q", output=err_out, returncode=1),
            )
            self.assertEqual(unrelated, [None])

        # 4. Config opt-out disables grounding
        with TestHost(
            plugin,
            services=FakeServices(settings={"compiler_grounding": False}),
            plugin_id="apple-doc-plugin",
        ) as disabled_host:
            opt_out = disabled_host.fire_hook(
                terminal.transform_output,
                TerminalOutput(command="swift build", output=err_out, returncode=1),
            )
            self.assertEqual(opt_out, [None])

    def test_slash_and_cli_commands(self):
        with TestHost(plugin, services=FakeServices(), plugin_id="apple-doc-plugin") as host:
            demo_md = host.run_command("apple-docs", "demo")
            self.assertIn("Apple Docs Ultra", demo_md)
            self.assertIn("::apple-doc{", demo_md)

            status_md = host.run_command("apple-docs", "status")
            self.assertIn("95,899", status_md)

            idiom_md = host.run_command("apple-docs", "idiom SharedPreferences")
            self.assertIn("AppStorage", idiom_md)

            doc_md = host.run_command("apple-docs", "doc NavigationSplitView")
            self.assertIn("NavigationSplitView", doc_md)

            cli_status = host.run_command("apple-docs status", {})
            status_text = cli_status.text if hasattr(cli_status, "text") else str(cli_status)
            self.assertIn("95,899", status_text)

            cli_search = host.run_command(
                "apple-docs search", {"query": "Navigation*View", "framework": "SwiftUI"}
            )
            search_text = cli_search.text if hasattr(cli_search, "text") else str(cli_search)
            self.assertIn("NavigationSplitView", search_text)

    def test_context_reference_provider_autocomplete_and_expand(self):
        providers = [p for p in plugin.providers if isinstance(p, ContextReferenceProvider)]
        self.assertEqual(len(providers), 1)
        provider = providers[0]
        self.assertEqual(provider.prefix, "apple")

        defaults = asyncio.run(provider.autocomplete("", limit=5))
        self.assertEqual(len(defaults), 5)
        self.assertTrue(all(item.text.startswith("@apple:") for item in defaults))

        idiom_hits = asyncio.run(provider.autocomplete("useEffect", limit=5))
        self.assertTrue(any("useEffect" in item.display for item in idiom_hits))

        expanded = asyncio.run(provider.expand("SwiftUI/NavigationSplitView"))
        self.assertIsNotNone(expanded)
        self.assertIn("NavigationSplitView", expanded)

    def test_dashboard_plugin_api_routes(self):
        api_path = ROOT_DIR / "dashboard" / "plugin_api.py"
        spec = importlib.util.spec_from_file_location("test_apple_docs_api", str(api_path))
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        st = mod.get_status()
        self.assertGreaterEqual(st["symbolCount"], 95000)

        sr = mod.search_docs(
            q="useEffect", mode="semantic", framework="SwiftUI", platform=None, symbol_type=None, limit=5
        )
        self.assertGreater(len(sr["results"]), 0)

        idioms = mod.get_idioms(ecosystem="react", q=None)
        self.assertGreater(idioms["count"], 0)

        diag = mod.diagnose_build_output({
            "command": "swift build",
            "output": "warning: 'foregroundColor' was deprecated in iOS 17.0",
            "returncode": 1,
        })
        self.assertTrue(diag["matched"])
        self.assertEqual(diag["findings"][0]["symbol"], "foregroundColor")

        doc = mod.get_doc(path="NavigationSplitView", framework="SwiftUI", live=False)
        self.assertTrue(doc["ok"])
        self.assertEqual(doc["title"], "NavigationSplitView")

        with self.assertRaises(mod.HTTPException) as ctx_err:
            mod.get_doc(path="")
        self.assertEqual(ctx_err.exception.status_code, 400)

        demo = mod.run_demo()
        self.assertIn("stats", demo)
        self.assertIn("markdown", demo)

        default_sr = mod.search_docs()
        self.assertIn("results", default_sr)

        lexical_sr = mod.search_docs(q="Navigation*View", mode="lexical", limit=10)
        self.assertGreater(len(lexical_sr["results"]), 0)

        default_diag = mod.diagnose_build_output()
        self.assertIn("matched", default_diag)

        all_idioms = mod.get_idioms()
        self.assertGreater(all_idioms["count"], 10)

    def test_desktop_plugin_manifest_and_sdk_imports(self):
        desktop_js = (ROOT_DIR / "desktop" / "plugin.js").read_text(encoding="utf-8")
        self.assertIn("id: PLUGIN_ID", desktop_js)
        self.assertIn("const PLUGIN_ID = 'apple-doc-plugin'", desktop_js)
        self.assertIn("from '@hermes/plugin-sdk'", desktop_js)
        self.assertNotIn("window.hermesDesktop", desktop_js)

    def test_dashboard_manifest_entry_resolves_and_registers(self):
        manifest = json.loads(
            (ROOT_DIR / "dashboard" / "manifest.json").read_text(encoding="utf-8")
        )
        entry = manifest.get("entry", "dist/index.js")
        entry_path = ROOT_DIR / "dashboard" / entry
        self.assertTrue(
            entry_path.is_file(),
            f"dashboard manifest entry must resolve to a real file: dashboard/{entry}",
        )
        bundle = entry_path.read_text(encoding="utf-8")
        self.assertIn("window.__HERMES_PLUGIN_SDK__", bundle)
        self.assertIn("window.__HERMES_PLUGINS__.register('apple-doc-plugin'", bundle)
        self.assertNotIn("fetch(", bundle)
        tab = manifest.get("tab") or {}
        self.assertEqual(tab.get("path"), "/apple-docs")

        self.assertIn("'/api/plugins/apple-doc-plugin'", bundle)
        for endpoint in ("/status", "/search?q="):
            self.assertIn(endpoint, bundle)
        rows = self.engine.search_symbols_data("NavigationSplitView", max_results=3)["results"]
        self.assertTrue(rows, "engine search must return rows for the contract check")
        for field in ("id", "title", "framework", "kind", "abstract", "webUrl"):
            self.assertIn(field, rows[0])
        stats = self.engine.get_index_stats()
        for field in ("symbolCount", "frameworkCount"):
            self.assertIn(field, stats)

    def test_bridge_child_env_isolates_credentials(self):
        """The bridge child env must pin APPLE_DOCS_DISABLE_ADC=1, resolve GEMINI_API_KEY
        only via injected services.secrets resolver, and never inherit ambient Google credentials."""
        from bridges.hermes import hermes_bridge

        env = hermes_bridge._build_isolated_child_env()
        self.assertEqual(env.get("APPLE_DOCS_DISABLE_ADC"), "1")
        self.assertNotIn("GEMINI_API_KEY", env)
        self.assertNotIn("GOOGLE_APPLICATION_CREDENTIALS", env)
        self.assertNotIn("GOOGLE_API_KEY", env)
        self.assertNotIn("GOOGLE_CLOUD_PROJECT", env)
        self.assertIn("PATH", env)

        env_with_secret = hermes_bridge._build_isolated_child_env(
            secret_resolver=lambda key: "profile-scoped-key" if key == "GEMINI_API_KEY" else None
        )
        self.assertEqual(env_with_secret.get("GEMINI_API_KEY"), "profile-scoped-key")
        self.assertEqual(env_with_secret.get("APPLE_DOCS_DISABLE_ADC"), "1")

    def test_docc_ssrf_and_prompt_injection_guards(self):
        """Regression E2.1 + E2.3: reject traversal/query/fragment DocC paths and javascript: links."""
        from bridges.hermes import native_engine as ne

        for bad in (
            "documentation/../../../x?a=b#",
            "/documentation/swiftui/view?token=1",
            "https://evil.example/documentation/swiftui/view",
            "other/path",
        ):
            self.assertIsNone(self.engine._fetch_live_docc_json(bad))

        rendered_link = ne._format_inline_docc(
            [{"type": "link", "title": "Docs", "destination": "javascript:alert(1)"}]
        )
        self.assertNotIn("javascript:", rendered_link)

        doc_md = self.engine.render_documentation_markdown(
            {
                "ok": True,
                "title": "TestSym",
                "framework": "SwiftUI",
                "kind": "struct",
                "path": "/documentation/swiftui/testsym",
                "source": "offline-db+docc-cdn",
                "abstract": 'Try ::apple-doc{title="Injected"}',
                "declaration": "```swift\nstruct TestSym {}\n```",
            },
            concise=False,
        )
        self.assertNotIn("::apple-doc{", doc_md)
        self.assertIn("````swift", doc_md)

    def test_context_ref_expand_resolves_once_and_stats_expose_live_telemetry(self):
        """Regression E1.7 + E5.6: expand() resolves once and stats include dbSizeMb/dbMode/ftsHealthy."""
        stats = self.engine.get_index_stats()
        self.assertGreater(stats.get("dbSizeMb", 0), 0)
        self.assertEqual(stats.get("dbMode"), "read-only")
        self.assertTrue(stats.get("ftsHealthy"))

        providers = [p for p in plugin.providers if isinstance(p, ContextReferenceProvider)]
        provider = providers[0]
        calls = 0
        orig = self.engine.get_documentation_data

        def counted(*a, **kw):
            nonlocal calls
            calls += 1
            return orig(*a, **kw)

        self.engine.get_documentation_data = counted
        try:
            out = asyncio.run(provider.expand("SwiftUI/NavigationSplitView"))
            self.assertIsNotNone(out)
            self.assertEqual(calls, 1)
        finally:
            self.engine.get_documentation_data = orig


if __name__ == "__main__":
    unittest.main()
