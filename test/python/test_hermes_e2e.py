import unittest

from hermes_sdk import ToolError
from hermes_sdk.testing import FakeServices, TestHost

from bridges.hermes import plugin
from bridges.hermes.hermes_bridge import close_all_bridges


class TestHermesE2E(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        close_all_bridges()

    def test_hermes_e2e_full_suite(self):
        with TestHost(plugin, services=FakeServices(), plugin_id="apple-doc-plugin") as host:
            # 1. get_version
            ver_res = host.call_tool("get_version", {})
            self.assertIn("v1.1.0", ver_res)

            # 2. index_info
            info_res = host.call_tool("index_info", {})
            self.assertIn("Apple Docs SQLite Index", info_res)
            self.assertNotEqual(ver_res, info_res)

            # 3. search_symbols
            search_res = host.call_tool(
                "search_symbols", {"query": "NavigationStack", "framework": "SwiftUI"}
            )
            self.assertIn("NavigationStack", search_res)

            # 4. semantic_search (cross-framework idiom)
            sem_res = host.call_tool(
                "semantic_search",
                {"query": "React useEffect equivalent", "framework": "SwiftUI", "maxResults": 5},
            )
            self.assertTrue("task" in sem_res or "onAppear" in sem_res)

            # 5. get_documentation
            doc_res = host.call_tool(
                "get_documentation",
                {"path": "NavigationStack", "framework": "SwiftUI", "concise": True},
            )
            self.assertTrue("NavigationStack" in doc_res or "SwiftUI" in doc_res)

            # 6. get_documentation empty path returns ToolError
            err_res = host.call_tool("get_documentation", {"path": "   "})
            self.assertIsInstance(err_res, ToolError)

            # 7. discover_technologies
            discover_res = host.call_tool("discover_technologies", {"pageSize": 5})
            self.assertTrue("SwiftUI" in discover_res or "Foundation" in discover_res)


if __name__ == "__main__":
    unittest.main()
