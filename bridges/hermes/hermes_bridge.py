"""
Hermes Agent to Node.js MCP Bridge for Apple Developer Documentation.

Maintains an optional warm Node.js child process running bin/launcher.cjs,
communicating over stdio using JSON-RPC 2.0 (Model Context Protocol) when
768-dimensional vector embeddings and Node.js >= 22 are available.
Honours Hermes profile credential isolation via injected `services.secrets.get`.
"""

from __future__ import annotations

import atexit
import collections
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Callable, Deque, Dict, Optional, Tuple

SecretResolver = Callable[[str], Optional[str]]


class BridgeError(RuntimeError):
    """Raised when the Node.js MCP bridge fails transport, handshake, or tool execution."""


_PASSTHROUGH_ENV_KEYS = (
    "PATH",
    "HOME",
    "USER",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "XDG_CACHE_HOME",
    "NODE_EXTRA_CA_CERTS",
    "APPLE_DOCS_DB_PATH",
    "APPLE_DOCS_EMBEDDING_PROVIDER",
    "APPLE_DOCS_EMBEDDING_MODEL_PATH",
    "APPLE_DOCS_EMBEDDING_DIMENSIONS",
    "APPLE_DOCS_SKIP_AUTO_IMPORT",
)

_SECRET_PATTERNS = (
    re.compile(r"AIza[0-9A-Za-z_-]{20,}"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"(?i)(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}"),
    re.compile(r"(?i)((?:api[_-]?key|token|secret|password)\s*[=:]\s*)[^\s,;\"']+"),
)


def _redact_text(text: str) -> str:
    """Mask common credential patterns in bridge error diagnostics."""
    redacted = text
    for pattern in _SECRET_PATTERNS:
        if pattern.groups:
            redacted = pattern.sub(r"\1[REDACTED]", redacted)
        else:
            redacted = pattern.sub("[REDACTED]", redacted)
    return redacted


def _resolve_gemini_key(
    secret_resolver: Optional[SecretResolver] = None,
) -> Optional[str]:
    """Resolve GEMINI_API_KEY strictly via the injected Hermes secret resolver."""
    if secret_resolver is None:
        return None
    try:
        gemini_key = secret_resolver("GEMINI_API_KEY")
        return gemini_key if isinstance(gemini_key, str) and gemini_key else None
    except Exception as exc:
        sys.stderr.write(
            f"[apple-doc-plugin] GEMINI_API_KEY not resolved via services.secrets: {_redact_text(str(exc))}\n"
        )
        return None


def _compute_key_fingerprint(key: Optional[str]) -> str:
    """Compute a non-secret SHA-256 prefix fingerprint for rotation detection."""
    if not key:
        return ""
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]


def _fingerprint_secret(secret_resolver: Optional[SecretResolver] = None) -> str:
    return _compute_key_fingerprint(_resolve_gemini_key(secret_resolver))


def _build_isolated_child_env(
    secret_resolver: Optional[SecretResolver] = None,
    resolved_key: Optional[str] = None,
) -> Dict[str, str]:
    """Construct a minimal child environment without copying cross-profile secrets."""
    env: Dict[str, str] = {}
    for key in _PASSTHROUGH_ENV_KEYS:
        val = os.environ.get(key)
        if val:
            env[key] = val

    # Catalog Rule 11: resolve optional API credentials strictly through
    # Hermes SDK `services.secrets.get(...)` for the active profile.
    gemini_key = resolved_key if resolved_key is not None else _resolve_gemini_key(secret_resolver)
    if gemini_key:
        env["GEMINI_API_KEY"] = gemini_key

    # Never inherit ambient Google Application Default Credentials
    # (GOOGLE_APPLICATION_CREDENTIALS / gcloud credential file / metadata
    # server) — under Hermes, the only accepted embedding credential is the
    # profile-scoped GEMINI_API_KEY resolved via `services.secrets`.
    env["APPLE_DOCS_DISABLE_ADC"] = "1"

    return env


class NodeMcpBridge:
    def __init__(
        self,
        launcher_path: Optional[Path] = None,
        secret_resolver: Optional[SecretResolver] = None,
    ):
        self.bridge_dir = Path(__file__).resolve().parent
        self.root_dir = self.bridge_dir.parent.parent
        self.launcher_path = launcher_path or (self.root_dir / "bin" / "launcher.cjs")
        self._secret_resolver = secret_resolver
        self._secret_fingerprint = _fingerprint_secret(secret_resolver)
        self.process: Optional[subprocess.Popen] = None
        self._init_lock = threading.Lock()
        self._lock = threading.RLock()
        self._req_id = 0
        self._pending_requests: Dict[int, threading.Event] = {}
        self._responses: Dict[int, Dict[str, Any]] = {}
        self._stdout_thread: Optional[threading.Thread] = None
        self._stderr_thread: Optional[threading.Thread] = None
        self._stderr_buffer: Deque[str] = collections.deque(maxlen=200)
        self._is_closing = False
        self._closed = False
        self._initialized = False

        atexit.register(self.close)

    def _check_node_version(self, node_bin: str) -> None:
        minimal_env = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": os.environ.get("HOME", ""),
        }
        try:
            res = subprocess.run(
                [node_bin, "-v"],
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
                check=True,
                env=minimal_env,
            )
            match = re.search(r"v(\d+)", res.stdout.strip())
            if match:
                major = int(match.group(1))
                if major < 22:
                    raise RuntimeError(
                        f"Node.js >= 22 is required (detected v{major}). Please upgrade your Node.js runtime."
                    )
        except Exception as err:
            if isinstance(err, RuntimeError):
                raise

    @staticmethod
    def _terminate_and_reap(
        proc: subprocess.Popen,
        threads: Tuple[Optional[threading.Thread], ...] = (),
    ) -> None:
        if proc.stdin is not None:
            try:
                proc.stdin.close()
            except Exception:
                pass
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=1.0)
            else:
                proc.wait(timeout=1.0)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=1.0)
            except Exception:
                pass
        finally:
            current = threading.current_thread()
            for thread in threads:
                if thread is not None and thread is not current and thread.is_alive():
                    thread.join(timeout=0.2)
            for pipe in (proc.stdout, proc.stderr):
                if pipe is not None:
                    try:
                        pipe.close()
                    except Exception:
                        pass

    def _ensure_process(self) -> None:
        with self._init_lock:
            if self._closed:
                raise BridgeError("Bridge is closed")

            if self.process is not None and self.process.poll() is None and self._initialized:
                return

            stale_proc: Optional[subprocess.Popen] = None
            stale_threads: Tuple[Optional[threading.Thread], ...] = ()
            with self._lock:
                if self.process is not None:
                    stale_proc = self.process
                    stale_threads = (self._stdout_thread, self._stderr_thread)
                    self.process = None
                    self._stdout_thread = None
                    self._stderr_thread = None

            if stale_proc is not None:
                self._terminate_and_reap(stale_proc, stale_threads)

            self._is_closing = False
            self._initialized = False

            node_bin = shutil.which("node")
            if not node_bin:
                raise RuntimeError(
                    "Node.js >= 22 is required to run the Node vector bridge. "
                    "The built-in Python SQLite FTS5 engine handles offline lookups automatically."
                )

            self._check_node_version(node_bin)

            if not self.launcher_path.exists():
                raise FileNotFoundError(f"Launcher script not found at {self.launcher_path}")

            resolved_key = _resolve_gemini_key(self._secret_resolver)
            self._secret_fingerprint = _compute_key_fingerprint(resolved_key)
            env = _build_isolated_child_env(resolved_key=resolved_key)
            with self._lock:
                self._stderr_buffer.clear()
                self._pending_requests.clear()
                self._responses.clear()

            proc: Optional[subprocess.Popen] = None
            stdout_thread: Optional[threading.Thread] = None
            stderr_thread: Optional[threading.Thread] = None
            try:
                proc = subprocess.Popen(
                    [node_bin, str(self.launcher_path)],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    cwd=str(self.root_dir),
                    env=env,
                )
                with self._lock:
                    self.process = proc

                stdout_thread = threading.Thread(
                    target=self._stdout_reader_loop,
                    args=(proc,),
                    daemon=True,
                )
                self._stdout_thread = stdout_thread
                stdout_thread.start()

                stderr_thread = threading.Thread(
                    target=self._stderr_reader_loop,
                    args=(proc,),
                    daemon=True,
                )
                self._stderr_thread = stderr_thread
                stderr_thread.start()

                self._initialize_handshake()
                self._initialized = True
            except Exception:
                with self._lock:
                    if self.process is proc:
                        self.process = None
                    self._stdout_thread = None
                    self._stderr_thread = None
                    self._initialized = False
                    for req_id, event in list(self._pending_requests.items()):
                        self._responses[req_id] = {
                            "error": {"code": -32000, "message": "Bridge initialization failed"}
                        }
                        event.set()
                    self._pending_requests.clear()
                if proc is not None:
                    self._terminate_and_reap(proc, (stdout_thread, stderr_thread))
                raise

    def _stdout_reader_loop(self, proc: Optional[subprocess.Popen] = None) -> None:
        proc = proc or self.process
        if not proc or not proc.stdout:
            return

        try:
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue

                if not isinstance(msg, dict):
                    continue

                msg_id = msg.get("id")
                if msg_id is not None:
                    with self._lock:
                        if proc is self.process:
                            event = self._pending_requests.pop(msg_id, None)
                            if event:
                                self._responses[msg_id] = msg
                                event.set()
        except (OSError, ValueError):
            pass
        finally:
            exit_code = proc.poll() if proc else None
            err_msg = f"Node MCP process terminated unexpectedly (exit code: {exit_code})"
            recent_stderr = list(self._stderr_buffer)[-3:]
            if recent_stderr:
                snippet = _redact_text(" | ".join(recent_stderr))
                if len(snippet) > 400:
                    snippet = snippet[:397] + "..."
                err_msg += f" ({snippet})"

            err_resp = {"error": {"code": -32000, "message": err_msg}}
            with self._lock:
                if proc is self.process:
                    for req_id, event in list(self._pending_requests.items()):
                        self._responses[req_id] = err_resp
                        event.set()
                    self._pending_requests.clear()

    def _stderr_reader_loop(self, proc: Optional[subprocess.Popen] = None) -> None:
        proc = proc or self.process
        if not proc or not proc.stderr:
            return

        try:
            for line in proc.stderr:
                line = line.rstrip()
                if line:
                    self._stderr_buffer.append(line)
        except Exception:
            pass

    def _initialize_handshake(self) -> None:
        req_id = self._next_id()
        payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "hermes-agent", "version": "1.1.0"},
            },
        }

        event = threading.Event()
        with self._lock:
            self._pending_requests[req_id] = event

        try:
            self._send_raw(payload)
        except Exception:
            with self._lock:
                self._pending_requests.pop(req_id, None)
            raise

        if not event.wait(timeout=60.0):
            with self._lock:
                self._pending_requests.pop(req_id, None)
            err_diagnostics = _redact_text("\n".join(list(self._stderr_buffer)[-5:]))
            raise TimeoutError(
                f"Timed out initializing Apple Doc MCP server. Recent stderr:\n{err_diagnostics}"
            )

        with self._lock:
            resp = self._responses.pop(req_id, None)

        if not isinstance(resp, dict) or not resp:
            raise BridgeError("Empty or invalid response during MCP initialize handshake")
        if "error" in resp:
            err = resp["error"]
            if isinstance(err, dict):
                code = err.get("code", "UNKNOWN")
                msg = err.get("message", "Unknown initialize error")
            else:
                code = "UNKNOWN"
                msg = str(err)
            raise BridgeError(f"MCP initialize handshake failed ({code}): {msg}")

        self._send_raw(
            {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}}
        )

    def _next_id(self) -> int:
        with self._lock:
            self._req_id += 1
            return self._req_id

    def _send_raw(self, payload: Dict[str, Any]) -> None:
        with self._lock:
            if not self.process or not self.process.stdin or self.process.poll() is not None:
                raise BridgeError("Node MCP process is not running or stdin is closed.")
            try:
                encoded = json.dumps(payload) + "\n"
                self.process.stdin.write(encoded)
                self.process.stdin.flush()
            except (BrokenPipeError, OSError) as err:
                raise BridgeError(f"Failed to communicate with Node MCP process: {err}")

    def call_tool(
        self, name: str, arguments: Optional[Dict[str, Any]] = None, timeout: float = 30.0
    ) -> str:
        self._ensure_process()
        req_id = self._next_id()
        payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {
                "name": name,
                "arguments": arguments or {},
            },
        }

        event = threading.Event()
        with self._lock:
            self._pending_requests[req_id] = event

        try:
            self._send_raw(payload)
        except Exception:
            with self._lock:
                self._pending_requests.pop(req_id, None)
            raise

        if not event.wait(timeout=timeout):
            with self._lock:
                self._pending_requests.pop(req_id, None)
            raise TimeoutError(f"Call to tool '{name}' timed out after {timeout}s.")

        with self._lock:
            resp = self._responses.pop(req_id, {})

        if "error" in resp:
            err = resp["error"]
            if isinstance(err, dict):
                code = err.get("code", "UNKNOWN")
                msg = err.get("message", "Unknown tool error")
            else:
                code = "UNKNOWN"
                msg = str(err)
            raise BridgeError(f"Error ({code}): {msg}")

        result = resp.get("result", {})
        if "content" in result and isinstance(result["content"], list):
            texts = [
                item["text"]
                for item in result["content"]
                if isinstance(item, dict) and item.get("type") == "text" and "text" in item
            ]
            if texts:
                return "\n".join(texts)

        return json.dumps(result, indent=2)

    def close(self) -> None:
        atexit.unregister(self.close)
        proc: Optional[subprocess.Popen] = None
        threads: Tuple[Optional[threading.Thread], ...] = ()

        with self._init_lock:
            with self._lock:
                if self._closed and self.process is None:
                    return
                self._is_closing = True
                self._closed = True
                self._initialized = False

                for req_id, event in list(self._pending_requests.items()):
                    self._responses[req_id] = {
                        "error": {"code": -32000, "message": "Bridge closed"}
                    }
                    event.set()
                self._pending_requests.clear()

                proc = self.process
                self.process = None
                threads = (self._stdout_thread, self._stderr_thread)
                self._stdout_thread = None
                self._stderr_thread = None

                if proc is not None and proc.stdin is not None:
                    try:
                        proc.stdin.close()
                    except Exception:
                        pass

        if proc is not None:
            self._terminate_and_reap(proc, threads)


_BRIDGES: Dict[str, NodeMcpBridge] = {}
_GLOBAL_LOCK = threading.RLock()


def get_bridge(
    profile: str = "default",
    secret_resolver: Optional[SecretResolver] = None,
) -> NodeMcpBridge:
    """Return a profile-scoped Node MCP bridge instance."""
    key = profile or "default"
    new_fingerprint = _fingerprint_secret(secret_resolver) if secret_resolver is not None else None
    stale_bridge: Optional[NodeMcpBridge] = None

    with _GLOBAL_LOCK:
        bridge = _BRIDGES.get(key)
        if bridge is None or bridge._closed:
            bridge = NodeMcpBridge(secret_resolver=secret_resolver)
            _BRIDGES[key] = bridge
        elif secret_resolver is not None:
            if new_fingerprint != bridge._secret_fingerprint:
                stale_bridge = bridge
                bridge = NodeMcpBridge(secret_resolver=secret_resolver)
                _BRIDGES[key] = bridge
            else:
                bridge._secret_resolver = secret_resolver

    if stale_bridge is not None:
        stale_bridge.close()
    return bridge


def close_bridge(profile: str = "default") -> None:
    """Close and evict a profile-scoped Node MCP bridge."""
    key = profile or "default"
    with _GLOBAL_LOCK:
        bridge = _BRIDGES.pop(key, None)
    if bridge is not None:
        bridge.close()


def close_all_bridges() -> None:
    """Close all active profile-scoped Node MCP bridges."""
    with _GLOBAL_LOCK:
        bridges = list(_BRIDGES.values())
        _BRIDGES.clear()
    for bridge in bridges:
        bridge.close()
