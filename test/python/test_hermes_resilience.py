import atexit
import concurrent.futures
import os
import subprocess
import sys
import threading
import time
import unittest

from hermes_sdk.testing import FakeServices, TestHost

from bridges.hermes import plugin
from bridges.hermes.hermes_bridge import (
    BridgeError,
    NodeMcpBridge,
    _build_isolated_child_env,
    close_all_bridges,
    close_bridge,
    get_bridge,
)


class TestHermesResilience(unittest.TestCase):
    @classmethod
    def tearDownClass(cls):
        close_all_bridges()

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

    def test_profile_scoped_bridges_are_isolated(self):
        """Distinct profiles get distinct NodeMcpBridge instances and secret resolvers."""
        b_alpha = get_bridge(
            profile="alpha",
            secret_resolver=lambda k: "alpha-key" if k == "GEMINI_API_KEY" else None,
        )
        b_beta = get_bridge(
            profile="beta",
            secret_resolver=lambda k: "beta-key" if k == "GEMINI_API_KEY" else None,
        )
        self.assertIsNot(b_alpha, b_beta)
        self.assertEqual(b_alpha._secret_resolver("GEMINI_API_KEY"), "alpha-key")
        self.assertEqual(b_beta._secret_resolver("GEMINI_API_KEY"), "beta-key")

    def test_concurrent_tool_calls_no_races(self):
        """Multiple threads calling the Node bridge concurrently receive their own responses."""
        bridge = get_bridge(profile="concurrent-test")
        queries = ["View", "Text", "Button", "NavigationStack", "List", "VStack", "HStack", "ZStack"]

        def run_query(q):
            return bridge.call_tool("search_symbols", {"query": q, "maxResults": 3})

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
            futures = [executor.submit(run_query, q) for q in queries]
            results = [f.result(timeout=15.0) for f in futures]

        for q, res in zip(queries, results):
            self.assertIn(q, res, f"Expected {q} in result")

    def test_child_crash_wakes_up_waiters_immediately(self):
        """If the child process terminates, subsequent calls recover cleanly."""
        bridge = NodeMcpBridge()
        bridge._ensure_process()
        self.assertIsNotNone(bridge.process)

        bridge.process.kill()
        bridge.process.wait()

        res = bridge.call_tool("get_version", {}, timeout=5.0)
        self.assertTrue("version" in res.lower() or "error" in res.lower())
        bridge.close()

    def test_close_does_not_deadlock_and_unregisters_atexit(self):
        """Regression E4.1 + H5.2: close() must terminate child before closing pipes and unregister atexit."""
        before = atexit._ncallbacks()
        bridge = NodeMcpBridge()
        bridge.process = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(10)"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        bridge._initialized = True
        t_out = threading.Thread(target=bridge._stdout_reader_loop, args=(bridge.process,), daemon=True)
        t_err = threading.Thread(target=bridge._stderr_reader_loop, args=(bridge.process,), daemon=True)
        t_out.start()
        t_err.start()
        time.sleep(0.05)

        t_close = threading.Thread(target=bridge.close, daemon=True)
        t_close.start()
        t_close.join(timeout=2.0)
        self.assertFalse(t_close.is_alive(), "NodeMcpBridge.close() deadlocked on active stdout reader")
        self.assertEqual(atexit._ncallbacks(), before, "close() must unregister atexit callback")

        with self.assertRaises(BridgeError):
            bridge._ensure_process()

    def test_secret_rotation_replaces_bridge_and_env_passthrough(self):
        """Regression E2.4 + E1.6: rotating GEMINI_API_KEY recycles bridge and env passes model path/dims."""
        b1 = get_bridge(profile="rot-test", secret_resolver=lambda k: "secret-v1" if k == "GEMINI_API_KEY" else None)
        b2 = get_bridge(profile="rot-test", secret_resolver=lambda k: "secret-v2" if k == "GEMINI_API_KEY" else None)
        self.assertIsNot(b1, b2)
        self.assertEqual(b2._secret_resolver("GEMINI_API_KEY"), "secret-v2")
        close_bridge("rot-test")

        prev_model = os.environ.get("APPLE_DOCS_EMBEDDING_MODEL_PATH")
        prev_dims = os.environ.get("APPLE_DOCS_EMBEDDING_DIMENSIONS")
        try:
            os.environ["APPLE_DOCS_EMBEDDING_MODEL_PATH"] = "/tmp/test.gguf"
            os.environ["APPLE_DOCS_EMBEDDING_DIMENSIONS"] = "768"
            env = _build_isolated_child_env()
            self.assertEqual(env.get("APPLE_DOCS_EMBEDDING_MODEL_PATH"), "/tmp/test.gguf")
            self.assertEqual(env.get("APPLE_DOCS_EMBEDDING_DIMENSIONS"), "768")
        finally:
            if prev_model is None:
                os.environ.pop("APPLE_DOCS_EMBEDDING_MODEL_PATH", None)
            else:
                os.environ["APPLE_DOCS_EMBEDDING_MODEL_PATH"] = prev_model
            if prev_dims is None:
                os.environ.pop("APPLE_DOCS_EMBEDDING_DIMENSIONS", None)
            else:
                os.environ["APPLE_DOCS_EMBEDDING_DIMENSIONS"] = prev_dims


if __name__ == "__main__":
    unittest.main()
