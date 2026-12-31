import concurrent.futures
import unittest

from hermes_sdk.testing import FakeServices, TestHost

from hermes import plugin
from hermes.native_engine import close_native_engine, get_native_engine


class TestHermesResilience(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        close_native_engine()

    def test_tool_params_accept_camel_case_and_ignore_extra_keys(self):
        """ToolParams accept camelCase schema aliases and safely ignore extra keys."""
        with TestHost(plugin, services=FakeServices(), plugin_id="apple-doc-plugin") as host:
            result = host.call_tool(
                "search_symbols",
                {"query": "View", "maxResults": 5, "unknown_extra_key": "ignored"},
            )
            self.assertIn("View", result)

            doc_result = host.call_tool(
                "get_documentation",
                {"path": "View", "framework": "SwiftUI", "concise": True},
            )
            self.assertTrue("View" in doc_result or "Protocol" in doc_result)

    def test_concurrent_native_engine_queries_no_races(self):
        """Multiple threads querying the pure-Python SQLite engine concurrently succeed safely."""
        engine = get_native_engine()
        queries = ["View", "Text", "Button", "NavigationStack", "List", "VStack", "HStack", "ZStack"]

        def run_query(q: str) -> str:
            data = engine.search_symbols_data(q, max_results=3)
            return engine.format_search_markdown(data, semantic=False)

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
            futures = [executor.submit(run_query, q) for q in queries]
            results = [f.result(timeout=15.0) for f in futures]

        for q, res in zip(queries, results):
            self.assertIn(q, res, f"Expected {q} in result")

    def test_engine_close_and_reopen_is_safe(self):
        """Closing native engine cleans up thread-local SQLite handles and allows fresh lookups."""
        close_native_engine()
        stats = get_native_engine().get_index_stats()
        self.assertTrue(stats["ok"])
        self.assertGreaterEqual(stats["symbolCount"], 95000)


if __name__ == "__main__":
    unittest.main()
