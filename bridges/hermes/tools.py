"""Hermes SDK tools for Apple Developer Documentation (`apple_docs` toolset)."""

from __future__ import annotations

import sys
import threading
import time
from typing import Any, Callable, Dict, Optional

from hermes_sdk import Plugin, ToolCall, ToolError, ToolParams
from pydantic import ConfigDict, Field, field_validator

from .hermes_bridge import _redact_text, get_bridge
from .native_engine import AppleDocsNativeEngine, get_native_engine

tools_plugin = Plugin()

_TOOLSET = "apple_docs"

_BRIDGE_FAILURE_THRESHOLD = 2
_BRIDGE_COOLDOWN_SECONDS = 60.0
_BRIDGE_LOG_INTERVAL_SECONDS = 30.0
_BRIDGE_STATE_LOCK = threading.Lock()
_BRIDGE_CIRCUIT: Dict[str, Dict[str, float]] = {}


class _StrictToolParams(ToolParams):
    model_config = ConfigDict(
        strict=True,
        extra="ignore",
        allow_inf_nan=False,
        validate_default=True,
        populate_by_name=True,
    )


class DiscoverTechnologiesParams(_StrictToolParams):
    page: int = Field(default=1, ge=1, description="Optional page number (default 1)")
    page_size: int = Field(
        default=25,
        ge=1,
        le=100,
        alias="pageSize",
        description="Optional page size (default 25, max 100)",
    )
    query: str = Field(
        default="",
        description="Optional keyword to filter technologies",
    )


class GetDocumentationParams(_StrictToolParams):
    path: str = Field(
        min_length=1,
        description=(
            "Symbol name or DocC path (e.g. 'NavigationSplitView', 'SecItemAdd', "
            "'/documentation/swiftui/griditem')."
        ),
    )
    framework: Optional[str] = Field(
        default=None,
        description="Optional framework name (e.g. 'SwiftUI', 'UIKit', 'SwiftData').",
    )
    concise: bool = Field(
        default=False,
        description="Compact token-budgeted mode returning declarations, availability, and parameters.",
    )


class _SearchFilterParams(_StrictToolParams):
    query: str = Field(
        min_length=1,
        description="Non-empty search query string.",
    )
    framework: Optional[str] = Field(
        default=None,
        description="Optional framework filter (e.g. 'SwiftUI', 'UIKit', 'SwiftData').",
    )
    max_results: int = Field(
        default=20,
        ge=1,
        le=100,
        alias="maxResults",
        description="Maximum results to return (default 20, max 100).",
    )
    platform: Optional[str] = Field(
        default=None,
        description="Optional platform filter (iOS, macOS, watchOS, tvOS, visionOS).",
    )
    symbol_type: Optional[str] = Field(
        default=None,
        alias="symbolType",
        description="Optional symbol kind filter (struct, class, protocol, func, var, macro, enum).",
    )

    @field_validator("query")
    @classmethod
    def _validate_non_blank_query(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("A non-empty 'query' is required.")
        return stripped


class SemanticSearchParams(_SearchFilterParams):
    query: str = Field(
        min_length=1,
        description=(
            "Natural language behavior ('prevent sheet swipe dismiss'), "
            "cross-framework idiom ('useEffect'), or API name."
        ),
    )
    framework: Optional[str] = Field(
        default=None,
        description="Optional framework filter (e.g. 'SwiftUI', 'Foundation', 'Security').",
    )


class SearchSymbolsParams(_SearchFilterParams):
    query: str = Field(
        min_length=1,
        description="Exact symbol name ('NavigationSplitView'), wildcard ('Grid*'), or keyword.",
    )


def _prefer_node_bridge(ctx: ToolCall) -> bool:
    try:
        return bool(ctx.services.settings.get("prefer_node_bridge", False))
    except Exception:
        return False


def _redact_exception(ctx: ToolCall, exc: Exception) -> str:
    text = str(exc)
    try:
        redaction = getattr(ctx.services, "redaction", None)
        if redaction is not None and callable(getattr(redaction, "redact", None)):
            text = str(redaction.redact(text))
    except Exception:
        pass
    return _redact_text(text)


def _reset_bridge_circuit(profile: Optional[str] = None) -> None:
    """Clear per-profile (or all) Node bridge circuit-breaker state."""
    with _BRIDGE_STATE_LOCK:
        if profile is None:
            _BRIDGE_CIRCUIT.clear()
        else:
            _BRIDGE_CIRCUIT.pop(profile or "default", None)


def _try_node_bridge(
    ctx: ToolCall,
    tool_name: str,
    call_args: Dict[str, Any],
    engine: AppleDocsNativeEngine,
) -> Optional[str]:
    prefer_node = _prefer_node_bridge(ctx)
    if not (prefer_node or (tool_name == "semantic_search" and engine.has_hydrated_vectors())):
        return None

    services = ctx.services
    profile = getattr(services, "profile", "default") or "default"
    now = time.monotonic()

    with _BRIDGE_STATE_LOCK:
        state = _BRIDGE_CIRCUIT.get(profile)
        if state is not None and state["open_until"] > now:
            return None

    try:
        secret_resolver = services.secrets.get if getattr(services, "secrets", None) else None
        result = get_bridge(profile=profile, secret_resolver=secret_resolver).call_tool(
            tool_name, call_args
        )
        with _BRIDGE_STATE_LOCK:
            if profile in _BRIDGE_CIRCUIT:
                _BRIDGE_CIRCUIT[profile]["failures"] = 0.0
                _BRIDGE_CIRCUIT[profile]["open_until"] = 0.0
        return result
    except Exception as exc:
        redacted = _redact_exception(ctx, exc)
        should_log = False
        tripped = False
        now = time.monotonic()

        with _BRIDGE_STATE_LOCK:
            state = _BRIDGE_CIRCUIT.setdefault(
                profile,
                {"failures": 0.0, "open_until": 0.0, "last_log": 0.0},
            )
            state["failures"] += 1.0
            if state["failures"] >= _BRIDGE_FAILURE_THRESHOLD:
                state["open_until"] = now + _BRIDGE_COOLDOWN_SECONDS
                tripped = True
            if now - state["last_log"] >= _BRIDGE_LOG_INTERVAL_SECONDS or state["last_log"] == 0.0:
                state["last_log"] = now
                should_log = True

        if should_log:
            suffix = (
                f" (pausing Node bridge for {int(_BRIDGE_COOLDOWN_SECONDS)}s)"
                if tripped
                else ""
            )
            sys.stderr.write(
                f"[apple-doc-plugin] Node bridge failed for '{tool_name}'; "
                f"falling back to native SQLite engine{suffix}: {redacted}\n"
            )
        return None


def _dispatch_tool(
    ctx: ToolCall,
    tool_name: str,
    params: Optional[ToolParams],
    fallback: Callable[[AppleDocsNativeEngine], str],
    *,
    call_args: Optional[Dict[str, Any]] = None,
) -> str:
    engine = get_native_engine()
    args = (
        call_args
        if call_args is not None
        else (params.model_dump(by_alias=True, exclude_none=True) if params is not None else {})
    )
    bridged = _try_node_bridge(ctx, tool_name, args, engine)
    if bridged is not None:
        return bridged
    return fallback(engine)


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="List indexed Apple SDK frameworks",
    emoji="📚",
)
def discover_technologies(ctx: ToolCall, params: DiscoverTechnologiesParams) -> str:
    """List and filter Apple SDK frameworks indexed in the local 95,899-symbol SQLite database
    (SwiftUI, SwiftData, UIKit, AppKit, Foundation, Observation, RealityKit, Vision, StoreKit, Security, etc.).
    """
    return _dispatch_tool(
        ctx,
        "discover_technologies",
        params,
        lambda engine: engine.format_discover_markdown(
            query=params.query,
            page=params.page,
            page_size=params.page_size,
        ),
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Fetch detailed Apple DocC symbol documentation",
    emoji="📖",
)
def get_documentation(ctx: ToolCall, params: GetDocumentationParams) -> str | ToolError:
    """Point lookup for detailed Apple symbol or article documentation (Swift 6 syntax declarations,
    parameters, return types, OS availability, deprecations). Resolves against the local 95,899-symbol
    SQLite database first and enriches from Apple's DocC JSON feed when reachable. Pass bare symbol names
    ('NavigationSplitView', 'interactiveDismissDisabled') or DocC paths ('/documentation/swiftui/view').
    """
    path = params.path.strip()
    if not path:
        return ToolError("A non-empty 'path' is required.", {"field": "path"})

    call_args = params.model_dump(by_alias=True, exclude_none=True)
    call_args["path"] = path
    return _dispatch_tool(
        ctx,
        "get_documentation",
        params,
        lambda engine: engine.format_documentation_markdown(
            path=path,
            framework=params.framework,
            concise=params.concise,
            allow_network=True,
        ),
        call_args=call_args,
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Hybrid semantic & idiom Apple API search",
    emoji="🔍",
)
def semantic_search(ctx: ToolCall, params: SemanticSearchParams) -> str:
    """Primary Apple API search combining Cross-Framework Idiom Expansion (React useEffect, CSS Flexbox,
    Android SharedPreferences/Room -> SwiftUI/SwiftData), behavioral intent matching, SQLite FTS5 BM25,
    and 768-d vector Reciprocal Rank Fusion (RRF) when dense vectors are hydrated.
    """
    return _dispatch_tool(
        ctx,
        "semantic_search",
        params,
        lambda engine: engine.format_search_markdown(
            engine.semantic_search_data(
                query=params.query,
                framework=params.framework,
                platform=params.platform,
                symbol_type=params.symbol_type,
                max_results=params.max_results,
            ),
            semantic=True,
        ),
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Offline SQLite FTS5 wildcard symbol search",
    emoji="⚡",
)
def search_symbols(ctx: ToolCall, params: SearchSymbolsParams) -> str:
    """Sub-5ms offline lexical symbol search over 95,899 Apple SDK symbols using SQLite FTS5 BM25
    with exact-title boosting and wildcard pattern matching ('Grid*', '*Style', 'Navigation*View').
    Purely local; never makes network calls.
    """
    return _dispatch_tool(
        ctx,
        "search_symbols",
        params,
        lambda engine: engine.format_search_markdown(
            engine.search_symbols_data(
                query=params.query,
                framework=params.framework,
                platform=params.platform,
                symbol_type=params.symbol_type,
                max_results=params.max_results,
            ),
            semantic=False,
        ),
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Apple Documentation engine version & status",
    emoji="ℹ️",
)
def get_version(ctx: ToolCall) -> str:
    """Get Apple Documentation engine version, indexed symbol count, framework list, and search mode."""
    return _dispatch_tool(
        ctx,
        "get_version",
        None,
        lambda engine: engine.format_version_markdown(),
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="SQLite index metadata & framework breakdown",
    emoji="📊",
)
def index_info(ctx: ToolCall) -> str:
    """Get runtime SQLite index metadata including 95,899 symbol breakdown, frameworks, and vector hydration status."""
    return _dispatch_tool(
        ctx,
        "index_info",
        None,
        lambda engine: engine.format_index_info_markdown(),
    )
