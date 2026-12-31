"""TDD suite for 768-d gemini-embedding-2 vector hydration and hybrid RRF in Hermes."""

from __future__ import annotations

import gzip
import hashlib
import importlib.util
import json
import sqlite3
import struct
import tempfile
import unittest
from pathlib import Path

from hermes_sdk import HttpResponse
from hermes_sdk.testing import FakePolicy, FakeServices

from hermes.native_engine import AppleDocsNativeEngine, close_native_engine

ROOT_DIR = Path(__file__).resolve().parents[2]
HERMES_DIR = ROOT_DIR / "hermes"


def _make_vec(hot_dim: int, dims: int = 768) -> list[float]:
    vals = [0.001] * dims
    vals[hot_dim] = 1.0
    return vals


def _build_fixture_vector_gz(tmpdir: Path) -> tuple[bytes, str]:
    vec_db = tmpdir / "fixture-vectors.db"
    conn = sqlite3.connect(str(vec_db))
    conn.executescript(
        """
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE semantic_items (
            id TEXT PRIMARY KEY,
            framework TEXT NOT NULL,
            title TEXT NOT NULL,
            kind TEXT NOT NULL,
            summary TEXT NOT NULL,
            path TEXT NOT NULL,
            embedding BLOB NOT NULL,
            media_url TEXT,
            media_type TEXT
        );
        """
    )
    items = [
        (
            "/documentation/swiftui/view/interactivedismissdisabled(_:)",
            "SwiftUI",
            "interactiveDismissDisabled(_:)",
            "method",
            "Conditionally prevents interactive dismissal of sheets and popovers.",
            "/documentation/swiftui/view/interactivedismissdisabled(_:)",
            struct.pack("<768f", *_make_vec(0)),
            None,
            None,
        ),
        (
            "/documentation/swiftui/navigationsplitview",
            "SwiftUI",
            "NavigationSplitView",
            "struct",
            "A view that presents views in two or three columns.",
            "/documentation/swiftui/navigationsplitview",
            struct.pack("<768f", *_make_vec(1)),
            None,
            None,
        ),
        (
            "/documentation/observation/observable()",
            "Observation",
            "@Observable",
            "macro",
            "Defines conformance to Observable for SwiftUI tracking.",
            "/documentation/observation/observable()",
            struct.pack("<768f", *_make_vec(2)),
            None,
            None,
        ),
    ]
    conn.executemany(
        "INSERT INTO semantic_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        items,
    )
    conn.executemany(
        "INSERT INTO meta VALUES (?, ?)",
        [("embedding_model", "gemini-embedding-2"), ("embedding_dimensions", "768")],
    )
    conn.commit()
    conn.close()

    gz_bytes = gzip.compress(vec_db.read_bytes(), compresslevel=6)
    sha = hashlib.sha256(gz_bytes).hexdigest()
    return gz_bytes, sha


class _RangeAndGeminiHttp:
    def __init__(self, gz_bytes: bytes, query_vec: list[float], *, redirect_host: str = "release-assets.githubusercontent.com"):
        self.gz_bytes = gz_bytes
        self.query_vec = query_vec
        self.redirect_host = redirect_host
        self.calls: list[dict] = []

    def request(self, method: str, url: str, *, headers=None, json=None, content=None, auth=None, timeout: float = 30.0):
        hdrs = {str(k).lower(): str(v) for k, v in (headers or {}).items()}
        self.calls.append({"method": method, "url": url, "headers": hdrs, "json": json})

        if "github.com/" in url and "releases/download" in url:
            return HttpResponse(
                302,
                {"Location": f"https://{self.redirect_host}/signed-asset.db.gz?sig=secret123"},
                b"",
            )

        if self.redirect_host in url:
            rng = hdrs.get("range", "")
            assert rng.startswith("bytes="), f"Expected Range header, got {rng!r}"
            start_s, end_s = rng[len("bytes=") :].split("-", 1)
            start = int(start_s)
            end = min(int(end_s), len(self.gz_bytes) - 1)
            chunk = self.gz_bytes[start : end + 1]
            return HttpResponse(
                206,
                {
                    "Content-Range": f"bytes {start}-{start + len(chunk) - 1}/{len(self.gz_bytes)}",
                    "Content-Length": str(len(chunk)),
                },
                chunk,
            )

        if "generativelanguage.googleapis.com" in url:
            return HttpResponse(
                200,
                {"Content-Type": "application/json"},
                self._encode_embed_response(),
            )

        raise AssertionError(f"Unexpected HTTP call: {method} {url}")

    def _encode_embed_response(self) -> bytes:
        return json.dumps({"embedding": {"values": self.query_vec}}).encode("utf-8")


class TestHermesDenseVectors(unittest.TestCase):
    def setUp(self):
        close_native_engine()

    def tearDown(self):
        close_native_engine()

    def test_chunked_range_hydration_and_live_gemini_embedding_2_rrf(self):
        with tempfile.TemporaryDirectory() as tmp_s, tempfile.TemporaryDirectory() as cache_s:
            tmp = Path(tmp_s)
            cache_dir = Path(cache_s)
            gz_bytes, expected_sha = _build_fixture_vector_gz(tmp)

            # Query vector aligns with hot_dim=0 -> interactiveDismissDisabled(_:)
            http = _RangeAndGeminiHttp(gz_bytes, _make_vec(0))
            fake_services = FakeServices(
                http=http,
                secrets={"GEMINI_API_KEY": "AIzaFakeSecretKey999"},
            )
            services = fake_services.to_services()

            eng = AppleDocsNativeEngine(root_dir=HERMES_DIR, data_dir=cache_dir)
            try:
                res = eng.hydrate_vectors(
                    http_service=services.http,
                    policy_service=services.policy,
                    data_dir=cache_dir,
                    expected_sha256=expected_sha,
                    chunk_bytes=512,
                )
                self.assertTrue(res["ok"])
                self.assertEqual(res["importedCount"], 3)
                self.assertGreaterEqual(len([c for c in http.calls if "release-assets" in c["url"]]), 2)

                stats = eng.get_index_stats(policy_service=services.policy, data_dir=cache_dir)
                self.assertEqual(stats["semanticItemCount"], 3)
                self.assertEqual(stats["mode"], "hybrid-768d")

                # Execute natural-language query with ZERO keyword overlap ("stop modal swipe closing")
                search = eng.semantic_search_data(
                    "stop modal swipe closing",
                    max_results=5,
                    http_service=services.http,
                    policy_service=services.policy,
                    secrets_service=services.secrets,
                    data_dir=cache_dir,
                )
                self.assertEqual(search["mode"], "hybrid-768d-rrf")
                self.assertGreaterEqual(len(search["results"]), 1)
                self.assertIn(
                    "interactiveDismissDisabled",
                    search["results"][0]["title"],
                )

                # Verify Gemini API key was sent strictly in header, never in URL, with Embeddings 2 prompt format
                gemini_calls = [c for c in http.calls if "generativelanguage.googleapis.com" in c["url"]]
                self.assertEqual(len(gemini_calls), 1)
                self.assertNotIn("AIzaFakeSecretKey999", gemini_calls[0]["url"])
                self.assertEqual(gemini_calls[0]["headers"].get("x-goog-api-key"), "AIzaFakeSecretKey999")
                self.assertNotIn("taskType", gemini_calls[0]["json"])
                self.assertEqual(gemini_calls[0]["json"]["outputDimensionality"], 768)
                self.assertIn(
                    "task: search result | query: stop modal swipe closing",
                    json.dumps(gemini_calls[0]["json"]),
                )

                # Without GEMINI_API_KEY, gracefully falls back to offline Idiom + FTS5 without error
                no_key_search = eng.semantic_search_data(
                    "NavigationSplitView",
                    max_results=5,
                    http_service=services.http,
                    policy_service=services.policy,
                    secrets_service=None,
                    data_dir=cache_dir,
                )
                self.assertIn(no_key_search["mode"], ("hybrid-idiom-rrf", "fts5-bm25"))
            finally:
                eng.close()
                fake_services.dispose()

    def test_vector_hydration_rejects_bad_sha256_evil_redirect_and_blocked_policy(self):
        with tempfile.TemporaryDirectory() as tmp_s, tempfile.TemporaryDirectory() as cache_s:
            tmp = Path(tmp_s)
            cache_dir = Path(cache_s)
            gz_bytes, _ = _build_fixture_vector_gz(tmp)
            eng = AppleDocsNativeEngine(root_dir=HERMES_DIR, data_dir=cache_dir)
            try:
                # 1. SHA-256 mismatch fails closed
                http_good_host = _RangeAndGeminiHttp(gz_bytes, _make_vec(0))
                with self.assertRaises(ValueError):
                    eng.hydrate_vectors(
                        http_service=http_good_host,
                        data_dir=cache_dir,
                        expected_sha256="0" * 64,
                        chunk_bytes=512,
                    )
                self.assertEqual(eng.get_index_stats(data_dir=cache_dir)["semanticItemCount"], 0)

                # 2. Disallowed redirect host fails closed
                http_evil_redirect = _RangeAndGeminiHttp(
                    gz_bytes, _make_vec(0), redirect_host="evil-attacker.example"
                )
                with self.assertRaises((PermissionError, ValueError)):
                    eng.hydrate_vectors(
                        http_service=http_evil_redirect,
                        data_dir=cache_dir,
                        chunk_bytes=512,
                    )

                # 3. PolicyService.check_fetch blocking github.com fails closed before any HTTP call
                blocked_policy = FakePolicy(blocked_hosts={"github.com"})
                http_unused = _RangeAndGeminiHttp(gz_bytes, _make_vec(0))
                with self.assertRaises(PermissionError):
                    eng.hydrate_vectors(
                        http_service=http_unused,
                        policy_service=blocked_policy,
                        data_dir=cache_dir,
                    )
                self.assertEqual(len(http_unused.calls), 0)
            finally:
                eng.close()

    def test_dashboard_api_exposes_vector_status_and_hydration(self):
        api_path = HERMES_DIR / "dashboard" / "plugin_api.py"
        spec = importlib.util.spec_from_file_location("test_apple_docs_vec_api", str(api_path))
        assert spec is not None and spec.loader is not None
        api = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(api)

        fake = FakeServices(secrets={"GEMINI_API_KEY": "AIzaSecret"})
        services = fake.to_services()
        try:
            st = api.get_status(services=services)
            self.assertTrue(st["hasGeminiKey"])
            self.assertIn("hydration", st)
            self.assertIn("vectorReleaseSizeMb", st)
        finally:
            fake.dispose()

    def test_google_api_key_fallback_detected_and_used_for_hybrid_768d(self):
        with tempfile.TemporaryDirectory() as tmp_s, tempfile.TemporaryDirectory() as cache_s:
            tmp = Path(tmp_s)
            cache_dir = Path(cache_s)
            gz_bytes, expected_sha = _build_fixture_vector_gz(tmp)
            http = _RangeAndGeminiHttp(gz_bytes, _make_vec(0))

            # Only GOOGLE_API_KEY set (GEMINI_API_KEY whitespace/empty)
            fake = FakeServices(
                http=http,
                secrets={"GEMINI_API_KEY": "   ", "GOOGLE_API_KEY": "AIzaGoogleFallbackKey777"},
            )
            services = fake.to_services()
            eng = AppleDocsNativeEngine(root_dir=HERMES_DIR, data_dir=cache_dir)
            try:
                eng.hydrate_vectors(
                    http_service=services.http,
                    policy_service=services.policy,
                    data_dir=cache_dir,
                    expected_sha256=expected_sha,
                    chunk_bytes=512,
                )
                search = eng.semantic_search_data(
                    "stop modal swipe closing",
                    max_results=5,
                    http_service=services.http,
                    policy_service=services.policy,
                    secrets_service=services.secrets,
                    data_dir=cache_dir,
                )
                self.assertEqual(search["mode"], "hybrid-768d-rrf")
                gemini_calls = [c for c in http.calls if "generativelanguage.googleapis.com" in c["url"]]
                self.assertEqual(len(gemini_calls), 1)
                self.assertEqual(gemini_calls[0]["headers"].get("x-goog-api-key"), "AIzaGoogleFallbackKey777")

                api_path = HERMES_DIR / "dashboard" / "plugin_api.py"
                spec = importlib.util.spec_from_file_location("test_apple_docs_google_fallback_api", str(api_path))
                assert spec is not None and spec.loader is not None
                api = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(api)
                st = api.get_status(services=services)
                self.assertTrue(st["hasGeminiKey"])
            finally:
                eng.close()
                fake.dispose()

        # Verify plugin.yaml declares both GEMINI_API_KEY and GOOGLE_API_KEY in optional_env
        yaml_text = (HERMES_DIR / "plugin.yaml").read_text(encoding="utf-8")
        self.assertIn("name: GEMINI_API_KEY", yaml_text)
        self.assertIn("name: GOOGLE_API_KEY", yaml_text)


if __name__ == "__main__":
    unittest.main()
