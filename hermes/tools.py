"""Hermes SDK tools for Apple Developer Documentation (`apple_docs` toolset)."""

from __future__ import annotations

from typing import Optional

from hermes_sdk import Plugin, ToolCall, ToolError, ToolParams
from pydantic import ConfigDict, Field, field_validator

from .native_engine import get_native_engine, redact_text_with_service

tools_plugin = Plugin()

_TOOLSET = "apple_docs"


def _policy_refused_error(exc: PermissionError) -> ToolError:
    return ToolError("Apple Docs index read blocked by host policy.", {"reason": "policy_refused"})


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


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="List indexed Apple SDK frameworks",
    emoji="📚",
)
def discover_technologies(ctx: ToolCall, params: DiscoverTechnologiesParams) -> str | ToolError:
    """List and filter Apple SDK frameworks indexed in the local 118,255-symbol SQLite database
    (SwiftUI, SwiftData, UIKit, AppKit, Foundation, FoundationModels, AppIntents, Metal, Observation, RealityKit, Vision, StoreKit, Security, etc.).
    """
    try:
        out = get_native_engine().format_discover_markdown(
            query=params.query,
            page=params.page,
            page_size=params.page_size,
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(out, ctx.services.redaction)


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Fetch detailed Apple DocC symbol documentation",
    emoji="📖",
)
def get_documentation(ctx: ToolCall, params: GetDocumentationParams) -> str | ToolError:
    """Point lookup for detailed Apple symbol or article documentation (Swift 6 syntax declarations,
    parameters, return types, OS availability, deprecations). Resolves against the local 118,255-symbol
    SQLite database first and enriches from Apple's DocC JSON feed when reachable. Pass bare symbol names
    ('NavigationSplitView', 'interactiveDismissDisabled') or DocC paths ('/documentation/swiftui/view').
    """
    path = params.path.strip()
    if not path:
        return ToolError("A non-empty 'path' is required.", {"field": "path"})

    try:
        out = get_native_engine().format_documentation_markdown(
            path=path,
            framework=params.framework,
            concise=params.concise,
            allow_network=True,
            http_service=ctx.services.http,
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(out, ctx.services.redaction)


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Hybrid semantic & idiom Apple API search",
    emoji="🔍",
)
def semantic_search(ctx: ToolCall, params: SemanticSearchParams) -> str | ToolError:
    """Primary Apple API search combining Cross-Framework Idiom Expansion (React useEffect, CSS Flexbox,
    Android SharedPreferences/Room -> SwiftUI/SwiftData), behavioral intent matching, and SQLite FTS5 BM25
    Reciprocal Rank Fusion (RRF).
    """
    engine = get_native_engine()
    try:
        data = engine.semantic_search_data(
            query=params.query,
            framework=params.framework,
            platform=params.platform,
            symbol_type=params.symbol_type,
            max_results=params.max_results,
            http_service=ctx.services.http,
            policy_service=ctx.services.policy,
            secrets_service=ctx.services.secrets,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(
        engine.format_search_markdown(data, semantic=True),
        ctx.services.redaction,
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Offline SQLite FTS5 wildcard symbol search",
    emoji="⚡",
)
def search_symbols(ctx: ToolCall, params: SearchSymbolsParams) -> str | ToolError:
    """Sub-5ms offline lexical symbol search over 118,255 Apple SDK symbols using SQLite FTS5 BM25
    with exact-title boosting and wildcard pattern matching ('Grid*', '*Style', 'Navigation*View').
    Purely local; never makes network calls.
    """
    engine = get_native_engine()
    try:
        data = engine.search_symbols_data(
            query=params.query,
            framework=params.framework,
            platform=params.platform,
            symbol_type=params.symbol_type,
            max_results=params.max_results,
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(
        engine.format_search_markdown(data, semantic=False),
        ctx.services.redaction,
    )


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="Apple Documentation engine version & status",
    emoji="ℹ️",
)
def get_version(ctx: ToolCall) -> str | ToolError:
    """Get Apple Documentation engine version, indexed symbol count, framework list, and search mode."""
    try:
        out = get_native_engine().format_version_markdown(
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(out, ctx.services.redaction)


@tools_plugin.tool(
    toolset=_TOOLSET,
    summary="SQLite index metadata & framework breakdown",
    emoji="📊",
)
def index_info(ctx: ToolCall) -> str | ToolError:
    """Get runtime SQLite index metadata including 118,255 symbol breakdown, frameworks, and search status."""
    try:
        out = get_native_engine().format_index_info_markdown(
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError as exc:
        return _policy_refused_error(exc)
    return redact_text_with_service(out, ctx.services.redaction)
