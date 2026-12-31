"""FastAPI backend routes for Apple Docs Studio in Hermes Desktop & Dashboard.

Mounted at `/api/plugins/apple-doc-plugin/` by the Hermes dashboard/desktop plugin host
via `dashboard_backend` (profile-scoped `DashboardServices` in both `in_process` and
`host` isolation modes).
"""

from __future__ import annotations

import copy
import importlib.util
import logging
import os
import sys
import threading
from pathlib import Path
from typing import Any

_logger = logging.getLogger(__name__)

_MAX_PARAM_LEN = 512
_MAX_DIAGNOSE_OUTPUT_CHARS = 32768
_VALID_MODES = frozenset({"semantic", "lexical"})
_VALID_ECOSYSTEMS = frozenset({"react", "web", "android", "general"})

try:
    from fastapi import APIRouter, Body, HTTPException, Query
except (ImportError, ModuleNotFoundError):
    class HTTPException(Exception):  # type: ignore[no-redef]
        """Lightweight fallback for fastapi.HTTPException when FastAPI is uninstalled."""

        def __init__(
            self,
            status_code: int = 500,
            detail: Any = None,
            headers: dict[str, str] | None = None,
        ) -> None:
            super().__init__(str(detail) if detail else f"HTTP {status_code}")
            self.status_code = status_code
            self.detail = detail
            self.headers = headers

    def Query(default: Any = ..., **kwargs: Any) -> Any:
        """Lightweight fallback Query marker."""
        return default

    def Body(default: Any = ..., **kwargs: Any) -> Any:
        """Lightweight fallback Body marker."""
        return default

    class APIRouter:  # type: ignore[no-redef]
        """Lightweight fallback router compatible with FastAPI's decorator interface."""

        def __init__(self, *args: Any, **kwargs: Any) -> None:
            self.routes: list[Any] = []

        def get(self, path: str, *args: Any, **kwargs: Any) -> Any:
            def decorator(fn: Any) -> Any:
                self.routes.append(("GET", path, fn))
                return fn
            return decorator

        def post(self, path: str, *args: Any, **kwargs: Any) -> Any:
            def decorator(fn: Any) -> Any:
                self.routes.append(("POST", path, fn))
                return fn
            return decorator


_ENGINE_MOD: Any = None
_ENGINE_LOCK = threading.Lock()
_NORMALIZED_IDIOMS_CACHE: list[tuple[dict[str, Any], str, str]] | None = None


def _unwrap_param(val: Any, fallback: Any = None, default: Any = None) -> Any:
    """Extract underlying value if val is a FastAPI Query/Body marker or Ellipsis, else return val."""
    fb = fallback if fallback is not None else default
    if hasattr(val, "default"):
        d = val.default
        return fb if d is ... else d
    return fb if val is ... else val


def _unwrap_opt_str(
    val: Any,
    *,
    name: str,
    max_len: int = _MAX_PARAM_LEN,
    ignore_all: bool = True,
    lower: bool = False,
) -> str | None:
    raw = _unwrap_param(val, None)
    if raw is None:
        return None
    text = str(raw).strip()
    if len(text) > max_len:
        raise HTTPException(
            status_code=400,
            detail=f"Parameter '{name}' exceeds maximum length of {max_len} characters.",
        )
    if not text or (ignore_all and text.lower() == "all"):
        return None
    return text.lower() if lower else text


def _unwrap_bool(val: Any, default: bool) -> bool:
    raw = _unwrap_param(val, default)
    if isinstance(raw, str):
        return raw.strip().lower() in ("true", "1", "yes")
    return bool(raw)


def _find_loaded_engine_module(engine_file: Path) -> Any:
    """Reuse an already-loaded native_engine module matching engine_file to prevent split-brain."""
    resolved_target = Path(os.path.realpath(str(engine_file)))
    for mod_name, mod in list(sys.modules.items()):
        if mod is None:
            continue
        if not (
            mod_name == "hermes.native_engine"
            or mod_name.endswith(".native_engine")
            or mod_name == "apple_docs_native_engine"
        ):
            continue
        mod_file = getattr(mod, "__file__", None)
        if not mod_file:
            continue
        try:
            if Path(os.path.realpath(str(mod_file))) == resolved_target and hasattr(mod, "get_native_engine"):
                return mod
        except OSError:
            continue
    return None


def _load_engine_module() -> Any:
    global _ENGINE_MOD
    if _ENGINE_MOD is not None:
        return _ENGINE_MOD

    with _ENGINE_LOCK:
        if _ENGINE_MOD is not None:
            return _ENGINE_MOD

        plugin_root = Path(os.path.realpath(str(Path(__file__).resolve().parents[1])))
        engine_file = Path(os.path.realpath(str(plugin_root / "native_engine.py")))
        if not engine_file.is_relative_to(plugin_root):
            raise HTTPException(status_code=500, detail="Native documentation engine unavailable.")

        # 1. Reuse any already-loaded native_engine module under any Hermes plugin prefix.
        existing = _find_loaded_engine_module(engine_file)
        if existing is not None:
            _ENGINE_MOD = existing
            return existing

        # 2. Check if hermes.native_engine is importable directly and matches engine_file.
        try:
            from hermes import native_engine as eng_mod

            mod_file = getattr(eng_mod, "__file__", None)
            if mod_file and Path(os.path.realpath(str(mod_file))) == engine_file:
                _ENGINE_MOD = eng_mod
                return eng_mod
        except ImportError:
            pass

        # 3. Load from confined sibling path as a last resort.
        if not engine_file.is_file():
            raise HTTPException(status_code=500, detail="Native documentation engine unavailable.")

        spec = importlib.util.spec_from_file_location("apple_docs_native_engine", str(engine_file))
        if spec is None or spec.loader is None:
            raise HTTPException(status_code=500, detail="Native documentation engine unavailable.")

        mod = importlib.util.module_from_spec(spec)
        sys.modules["apple_docs_native_engine"] = mod
        spec.loader.exec_module(mod)
        _ENGINE_MOD = mod
        return mod


def _get_normalized_idioms(mod: Any) -> list[tuple[dict[str, Any], str, str]]:
    global _NORMALIZED_IDIOMS_CACHE
    with _ENGINE_LOCK:
        if _NORMALIZED_IDIOMS_CACHE is not None:
            return _NORMALIZED_IDIOMS_CACHE
        raw_idioms = list(getattr(mod, "CROSS_FRAMEWORK_IDIOMS", []))
        cached = []
        for i in raw_idioms:
            eco = str(i.get("ecosystem", "")).lower()
            search_blob = " ".join([
                str(i.get("idiom", "")),
                str(i.get("description", "")),
                str(i.get("category", "")),
                " ".join(str(s) for s in i.get("appleSymbols", [])),
                " ".join(str(a) for a in i.get("aliases", [])),
                " ".join(str(f) for f in i.get("frameworks", [])),
            ]).lower()
            cached.append((i, eco, search_blob))
        _NORMALIZED_IDIOMS_CACHE = cached
        return cached


def _engine() -> Any:
    mod = _load_engine_module()
    if not hasattr(mod, "get_native_engine"):
        raise HTTPException(status_code=500, detail="Native documentation engine unavailable.")
    return mod.get_native_engine()


def _redact_payload(payload: Any, services: Any) -> Any:
    redaction = getattr(services, "redaction", None) if services is not None else None
    if redaction is None:
        return payload
    mod = _load_engine_module()
    helper = getattr(mod, "redact_value_with_service", None)
    if callable(helper):
        return helper(payload, redaction)
    return payload


def _resolve_request_services(dashboard_services: Any) -> Any:
    """Resolve the active profile's `Services` inside a mounted dashboard request."""
    if dashboard_services is None:
        return None
    try:
        return dashboard_services.services
    except RuntimeError as exc:
        raise HTTPException(status_code=403, detail="Plugin is not active in this profile.") from exc


def _has_gemini_api_key(services: Any) -> bool:
    secrets = getattr(services, "secrets", None) if services is not None else None
    if secrets is None or not callable(getattr(secrets, "get", None)):
        return False
    try:
        mod = _load_engine_module()
        resolver = getattr(mod, "resolve_gemini_api_key", None)
        if callable(resolver):
            return bool(resolver(secrets))
    except Exception:
        pass
    for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        try:
            val = secrets.get(env_name)
            if val and str(val).strip():
                return True
        except Exception:
            continue
    return False


def get_status(*, services: Any = None) -> dict[str, Any]:
    """Return index readiness stats, symbol/framework counts, vector status, and engine metadata."""
    policy = getattr(services, "policy", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        eng = _engine()
        mod = _load_engine_module()
        rel_bytes = int(getattr(mod, "VECTOR_RELEASE_BYTE_SIZE", 273_904_139))
        st = eng.get_index_stats(policy_service=policy, data_dir=data_dir)
        st["hasGeminiKey"] = _has_gemini_api_key(services)
        st["vectorReleaseSizeMb"] = round(rel_bytes / (1024 * 1024), 1)
        st["hydration"] = eng.get_hydration_status()
        return _redact_payload(st, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Failed to fetch index stats")
        raise HTTPException(status_code=500, detail="Failed to fetch index stats.") from exc


def trigger_vector_hydration(
    payload: dict[str, Any] = Body(default={}),  # noqa: B008
    *,
    services: Any = None,
) -> dict[str, Any]:
    """Start SHA-256-verified 768-d vector hydration from GitHub Releases in the background."""
    raw_payload = _unwrap_param(payload, default={})
    force = bool(raw_payload.get("force")) if isinstance(raw_payload, dict) else False
    http = getattr(services, "http", None) if services is not None else None
    policy = getattr(services, "policy", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        status = _engine().start_vector_hydration(
            http_service=http,
            policy_service=policy,
            data_dir=data_dir,
            force=force,
        )
        return _redact_payload({"ok": True, "hydration": status}, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Vector hydration blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Failed to start vector hydration")
        raise HTTPException(status_code=500, detail="Failed to start vector hydration.") from exc


def get_vectors_status(*, services: Any = None) -> dict[str, Any]:
    """Return live progress for background vector hydration plus current semantic count."""
    policy = getattr(services, "policy", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        eng = _engine()
        st = eng.get_index_stats(policy_service=policy, data_dir=data_dir)
        return _redact_payload(
            {
                "ok": True,
                "semanticItemCount": st.get("semanticItemCount", 0),
                "mode": st.get("mode", "hybrid-idiom-fts5"),
                "hasGeminiKey": _has_gemini_api_key(services),
                "hydration": eng.get_hydration_status(),
            },
            services,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except Exception as exc:
        _logger.exception("Failed to fetch vector hydration status")
        raise HTTPException(status_code=500, detail="Failed to fetch vector status.") from exc


def search_docs(
    q: str = Query("", description="Symbol name, wildcard ('Grid*'), React/Android idiom, or behavioral query"),
    mode: str = Query("semantic", description="semantic | lexical"),
    framework: str | None = Query(None, description="Optional framework filter (e.g. SwiftUI)"),
    platform: str | None = Query(None, description="Optional platform filter (e.g. iOS, visionOS)"),
    symbol_type: str | None = Query(None, description="Optional symbol kind filter"),
    limit: int = Query(20, ge=1, le=100),
    *,
    services: Any = None,
) -> dict[str, Any]:
    """Execute hybrid Reciprocal Rank Fusion semantic search or lexical FTS5 search."""
    q_val = _unwrap_opt_str(q, name="q", ignore_all=False) or ""
    mode_val = _unwrap_opt_str(mode, name="mode", ignore_all=False, lower=True) or "semantic"
    if mode_val not in _VALID_MODES:
        raise HTTPException(
            status_code=400,
            detail="Invalid 'mode' parameter. Expected 'semantic' or 'lexical'.",
        )

    framework_val = _unwrap_opt_str(framework, name="framework")
    platform_val = _unwrap_opt_str(platform, name="platform")
    symbol_type_val = _unwrap_opt_str(symbol_type, name="symbol_type")

    limit_val = _unwrap_param(limit, 20)
    try:
        limit_int = int(limit_val)
    except (ValueError, TypeError):
        limit_int = 20
    limit_int = max(1, min(limit_int, 100))

    policy = getattr(services, "policy", None) if services is not None else None
    http = getattr(services, "http", None) if services is not None else None
    secrets = getattr(services, "secrets", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        eng = _engine()
        if mode_val == "lexical" or "*" in q_val or "?" in q_val:
            result = eng.search_symbols_data(
                query=q_val,
                framework=framework_val,
                platform=platform_val,
                symbol_type=symbol_type_val,
                max_results=limit_int,
                policy_service=policy,
                data_dir=data_dir,
            )
        else:
            result = eng.semantic_search_data(
                query=q_val,
                framework=framework_val,
                platform=platform_val,
                symbol_type=symbol_type_val,
                max_results=limit_int,
                http_service=http,
                policy_service=policy,
                secrets_service=secrets,
                data_dir=data_dir,
            )
        return _redact_payload(result, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        err_msg = str(exc).lower()
        if "fts5" in err_msg or "syntax error" in err_msg or "unrecognized token" in err_msg:
            raise HTTPException(status_code=400, detail="Invalid search query syntax.") from exc
        _logger.exception("Search failed due to internal error")
        raise HTTPException(status_code=500, detail="Search failed due to an internal error.") from exc


def get_doc(
    path: str = Query(..., description="Symbol title or DocC path"),
    framework: str | None = Query(None, description="Optional framework disambiguator"),
    concise: bool = Query(False),
    live: bool = Query(True, description="Enrich with live developer.apple.com DocC JSON when reachable"),
    *,
    services: Any = None,
) -> dict[str, Any]:
    """Retrieve grounded documentation for an exact Apple symbol or DocC path."""
    path_val = _unwrap_opt_str(path, name="path", ignore_all=False)
    if not path_val:
        raise HTTPException(status_code=400, detail="A non-empty 'path' parameter is required.")

    framework_val = _unwrap_opt_str(framework, name="framework")
    concise_val = _unwrap_bool(concise, False)
    live_val = _unwrap_bool(live, True)

    policy = getattr(services, "policy", None) if services is not None else None
    http = getattr(services, "http", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        result = _engine().get_documentation_data(
            path=path_val,
            framework=framework_val,
            concise=concise_val,
            allow_network=live_val,
            http_service=http,
            policy_service=policy,
            data_dir=data_dir,
        )
        return _redact_payload(result, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Failed to fetch documentation")
        raise HTTPException(status_code=500, detail="Failed to fetch documentation.") from exc


def get_idioms(
    ecosystem: str | None = Query(None, description="react | web | android | general"),
    q: str | None = Query(None, description="Filter idioms"),
) -> dict[str, Any]:
    """Retrieve cross-framework translation patterns (React, Android, Web CSS -> SwiftUI)."""
    eco_val = _unwrap_opt_str(ecosystem, name="ecosystem", ignore_all=True, lower=True)
    if eco_val is not None and eco_val not in _VALID_ECOSYSTEMS:
        raise HTTPException(
            status_code=400,
            detail="Invalid 'ecosystem' parameter. Expected react, web, android, general, or all.",
        )

    needle = _unwrap_opt_str(q, name="q", ignore_all=False, lower=True) or ""

    try:
        mod = _load_engine_module()
        cached = _get_normalized_idioms(mod)
        matched = []
        for item, eco, blob in cached:
            if eco_val and eco != eco_val:
                continue
            if needle and needle not in blob:
                continue
            matched.append(copy.deepcopy(item))
        return {"count": len(matched), "idioms": matched}
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Failed to fetch idioms")
        raise HTTPException(status_code=500, detail="Failed to fetch idioms.") from exc


def diagnose_build_output(
    payload: dict[str, Any] = Body(default={}),  # noqa: B008
    *,
    services: Any = None,
) -> dict[str, Any]:
    """Extract deprecated/missing Apple symbols from Swift/Xcode build output and ground them."""
    raw_payload = _unwrap_param(payload, default={})
    if not isinstance(raw_payload, dict):
        raise HTTPException(status_code=400, detail="Request body must be a JSON object.")

    command = str(raw_payload.get("command") or "swift build")[:_MAX_PARAM_LEN]
    output = str(raw_payload.get("output") or "")
    if len(output) > _MAX_DIAGNOSE_OUTPUT_CHARS:
        output = output[-_MAX_DIAGNOSE_OUTPUT_CHARS:]
    rc_val = raw_payload.get("returncode")
    try:
        returncode = int(rc_val) if rc_val is not None else 1
    except (ValueError, TypeError):
        returncode = 1

    policy = getattr(services, "policy", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        result = _engine().diagnose_compiler_output(
            command=command,
            output=output,
            returncode=returncode,
            policy_service=policy,
            data_dir=data_dir,
        )
        return _redact_payload(result, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Compiler output diagnosis failed")
        raise HTTPException(status_code=500, detail="Diagnosis failed.") from exc


def run_demo(*, services: Any = None) -> dict[str, Any]:
    """Run full showcase benchmark across stats, search, idioms, and compiler diagnostics."""
    policy = getattr(services, "policy", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None
    try:
        result = _engine().run_showcase_demo(policy_service=policy, data_dir=data_dir)
        return _redact_payload(result, services)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Apple Docs index read blocked by host policy.") from exc
    except HTTPException:
        raise
    except Exception as exc:
        _logger.exception("Showcase demo failed")
        raise HTTPException(status_code=500, detail="Showcase demo failed.") from exc


def build_router(dashboard_services: Any = None) -> APIRouter:
    """Build the FastAPI APIRouter bound to Hermes's request-scoped DashboardServices."""
    routes = APIRouter()

    @routes.get("/status")
    def _status() -> dict[str, Any]:
        return get_status(services=_resolve_request_services(dashboard_services))

    @routes.get("/search")
    def _search(
        q: str = Query("", description="Symbol name, wildcard ('Grid*'), React/Android idiom, or behavioral query"),
        mode: str = Query("semantic", description="semantic | lexical"),
        framework: str | None = Query(None, description="Optional framework filter (e.g. SwiftUI)"),
        platform: str | None = Query(None, description="Optional platform filter (e.g. iOS, visionOS)"),
        symbol_type: str | None = Query(None, description="Optional symbol kind filter"),
        limit: int = Query(20, ge=1, le=100),
    ) -> dict[str, Any]:
        return search_docs(
            q=q,
            mode=mode,
            framework=framework,
            platform=platform,
            symbol_type=symbol_type,
            limit=limit,
            services=_resolve_request_services(dashboard_services),
        )

    @routes.get("/doc")
    def _doc(
        path: str = Query(..., description="Symbol title or DocC path"),
        framework: str | None = Query(None, description="Optional framework disambiguator"),
        concise: bool = Query(False),
        live: bool = Query(True, description="Enrich with live developer.apple.com DocC JSON when reachable"),
    ) -> dict[str, Any]:
        return get_doc(
            path=path,
            framework=framework,
            concise=concise,
            live=live,
            services=_resolve_request_services(dashboard_services),
        )

    @routes.get("/idioms")
    def _idioms(
        ecosystem: str | None = Query(None, description="react | web | android | general"),
        q: str | None = Query(None, description="Filter idioms"),
    ) -> dict[str, Any]:
        _resolve_request_services(dashboard_services)
        return get_idioms(ecosystem=ecosystem, q=q)

    @routes.post("/diagnose")
    def _diagnose(payload: dict[str, Any] = Body(default={})) -> dict[str, Any]:  # noqa: B008
        return diagnose_build_output(
            payload=payload,
            services=_resolve_request_services(dashboard_services),
        )

    @routes.get("/demo")
    def _demo() -> dict[str, Any]:
        return run_demo(services=_resolve_request_services(dashboard_services))

    @routes.get("/vectors/status")
    def _vectors_status() -> dict[str, Any]:
        return get_vectors_status(services=_resolve_request_services(dashboard_services))

    @routes.post("/vectors/hydrate")
    def _vectors_hydrate(payload: dict[str, Any] = Body(default={})) -> dict[str, Any]:  # noqa: B008
        return trigger_vector_hydration(
            payload=payload,
            services=_resolve_request_services(dashboard_services),
        )

    return routes


class AppleDocsDashboardBackend:
    """Hermes DashboardBackend exporting profile-scoped FastAPI routes."""

    def build_router(self, services: Any) -> APIRouter:
        return build_router(services)


dashboard_backend = AppleDocsDashboardBackend()

__all__ = [
    "AppleDocsDashboardBackend",
    "HTTPException",
    "build_router",
    "dashboard_backend",
    "diagnose_build_output",
    "get_doc",
    "get_idioms",
    "get_status",
    "get_vectors_status",
    "run_demo",
    "search_docs",
    "trigger_vector_hydration",
]
