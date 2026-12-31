"""Hermes SDK slash command (`/apple-docs`) and CLI subcommands (`hermes apple-docs ...`)."""

from __future__ import annotations

from typing import Any, Mapping

from hermes_sdk import CliArgument, CliContext, CliResult, Plugin
from hermes_sdk.commands import CliValue, CommandContext

from .native_engine import (
    CROSS_FRAMEWORK_IDIOMS,
    get_native_engine,
    redact_text_with_service,
)

commands_plugin = Plugin()


def run_slash_query(raw_args: str = "", *, services: Any = None) -> str:
    """Execute `/apple-docs` subcommand logic against the local SQLite engine."""
    engine = get_native_engine()
    policy = getattr(services, "policy", None) if services is not None else None
    http = getattr(services, "http", None) if services is not None else None
    secrets = getattr(services, "secrets", None) if services is not None else None
    redaction = getattr(services, "redaction", None) if services is not None else None
    data_dir = getattr(services, "data_dir", None) if services is not None else None

    text = (raw_args or "").strip()
    try:
        if not text or text.lower() == "demo":
            result = engine.run_showcase_demo(policy_service=policy, data_dir=data_dir)["markdown"]
            return redact_text_with_service(result, redaction)

        parts = text.split(None, 1)
        sub = parts[0].lower()
        rest = parts[1].strip() if len(parts) > 1 else ""

        if sub in ("status", "info", "version"):
            return redact_text_with_service(
                engine.format_version_markdown(policy_service=policy, data_dir=data_dir), redaction
            )

        if sub in ("index", "index_info", "indexinfo"):
            return redact_text_with_service(
                engine.format_index_info_markdown(policy_service=policy, data_dir=data_dir), redaction
            )

        if sub in ("frameworks", "tech", "discover"):
            return redact_text_with_service(
                engine.format_discover_markdown(
                    query=rest, policy_service=policy, data_dir=data_dir
                ),
                redaction,
            )

        if sub in ("idiom", "translate", "bridge"):
            if not rest:
                rows = [
                    "| Source Ecosystem | Idiom | Native Apple Equivalent |",
                    "| :--- | :--- | :--- |",
                ]
                for m in CROSS_FRAMEWORK_IDIOMS[:12]:
                    rows.append(
                        f"| `{m['ecosystem']}` | **{m['idiom']}** | {', '.join(f'`{s}`' for s in m['appleSymbols'][:3])} |"
                    )
                rows.append(
                    "\nTry `/apple-docs idiom useEffect` or `/apple-docs idiom SharedPreferences`."
                )
                return "\n".join(rows)
            data = engine.semantic_search_data(
                query=rest,
                max_results=6,
                http_service=http,
                policy_service=policy,
                secrets_service=secrets,
                data_dir=data_dir,
            )
            return redact_text_with_service(
                engine.format_search_markdown(data, semantic=True), redaction
            )

        if sub in ("doc", "symbol"):
            if not rest:
                return "Usage: `/apple-docs doc <SymbolName or /documentation/framework/symbol>`"
            return redact_text_with_service(
                engine.format_documentation_markdown(
                    path=rest,
                    concise=True,
                    http_service=http,
                    policy_service=policy,
                    data_dir=data_dir,
                ),
                redaction,
            )

        if sub == "diagnose":
            sample = rest or (
                "warning: 'NavigationView' was deprecated in iOS 16.0\n"
                "error: value of type 'some View' has no member 'navigationBarItems'"
            )
            diag = engine.diagnose_compiler_output(
                "swift build", sample, returncode=1, policy_service=policy, data_dir=data_dir
            )
            out = (
                diag["annotation"]
                or "No deprecated or unknown Apple symbols detected in input."
            )
            return redact_text_with_service(out, redaction)

        if sub in ("vectors", "hydrate"):
            force_flag = rest.lower() in ("--force", "force")
            res = engine.hydrate_vectors(
                http_service=http,
                policy_service=policy,
                data_dir=data_dir,
                force=force_flag,
            )
            has_key = False
            if secrets is not None and callable(getattr(secrets, "get", None)):
                try:
                    has_key = bool(secrets.get("GEMINI_API_KEY"))
                except Exception:
                    has_key = False
            key_note = (
                "`GEMINI_API_KEY` detected — `hybrid-768d-rrf` active."
                if has_key
                else "Set `GEMINI_API_KEY` in your Hermes profile secrets to enable live 768-d query embedding."
            )
            msg = (
                f"✓ Hydrated **{res['totalVectors']:,}** 768-d `gemini-embedding-2` vectors into `plugin-data/apple-docs.db`.\n"
                f"{key_note}"
            )
            return redact_text_with_service(msg, redaction)

        if sub == "search":
            q = rest or "NavigationSplitView"
            return redact_text_with_service(
                engine.format_search_markdown(
                    engine.search_symbols_data(
                        query=q, max_results=8, policy_service=policy, data_dir=data_dir
                    ),
                    semantic=False,
                ),
                redaction,
            )

        return redact_text_with_service(
            engine.format_search_markdown(
                engine.semantic_search_data(
                    query=text,
                    max_results=8,
                    http_service=http,
                    policy_service=policy,
                    secrets_service=secrets,
                    data_dir=data_dir,
                ),
                semantic=True,
            ),
            redaction,
        )
    except PermissionError:
        return "Apple Docs index read blocked by host policy."


@commands_plugin.command(
    "apple-docs",
    description=(
        "Search 118.3k offline Apple SDK symbols, translate React/Android idioms, "
        "or run `/apple-docs demo`"
    ),
    args_hint="[demo | status | idiom <term> | doc <symbol> | search <query>]",
)
def handle_slash_command(ctx: CommandContext, raw_args: str = "") -> str:
    return run_slash_query(raw_args, services=ctx.services)


@commands_plugin.cli_command(
    "apple-docs demo",
    description="Run zero-API-key benchmark across search, idioms, and compiler diagnostics",
)
def cli_demo(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    return CliResult(run_slash_query("demo", services=ctx.services), status=0)


@commands_plugin.cli_command(
    "apple-docs status",
    description="Show offline SQLite symbol count, frameworks, and engine health",
)
def cli_status(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    return CliResult(run_slash_query("status", services=ctx.services), status=0)


@commands_plugin.cli_command(
    "apple-docs search",
    description="Search 118,255 offline Apple SDK symbols (supports * wildcards)",
    arguments=(
        CliArgument("query", help="Search query or wildcard pattern"),
        CliArgument(
            "--framework",
            aliases=("-f",),
            default=None,
            help="Filter by Apple framework",
        ),
    ),
)
def cli_search(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    query = str(args.get("query") or "").strip()
    fw_raw = args.get("framework")
    framework = str(fw_raw).strip() if fw_raw else None
    eng = get_native_engine()
    try:
        output = eng.format_search_markdown(
            eng.search_symbols_data(
                query,
                framework=framework,
                max_results=10,
                policy_service=ctx.services.policy,
                data_dir=getattr(ctx.services, "data_dir", None),
            ),
            semantic=False,
        )
    except PermissionError:
        return CliResult("Apple Docs index read blocked by host policy.", status=1)
    return CliResult(redact_text_with_service(output, ctx.services.redaction), status=0)


@commands_plugin.cli_command(
    "apple-docs idiom",
    description="Translate React/Web/Android idioms into native Apple APIs",
    arguments=(
        CliArgument(
            "query",
            optional=True,
            default="",
            help="Idiom or behavioral description",
        ),
    ),
)
def cli_idiom(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    query = str(args.get("query") or "").strip()
    return CliResult(run_slash_query(f"idiom {query}".strip(), services=ctx.services), status=0)


@commands_plugin.cli_command(
    "apple-docs doc",
    description="Fetch point-lookup documentation for an Apple symbol",
    arguments=(
        CliArgument("path", help="Symbol title or DocC path"),
        CliArgument(
            "--framework",
            aliases=("-f",),
            default=None,
            help="Optional framework disambiguator",
        ),
    ),
)
def cli_doc(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    path = str(args.get("path") or "").strip()
    fw_raw = args.get("framework")
    framework = str(fw_raw).strip() if fw_raw else None
    eng = get_native_engine()
    try:
        output = eng.format_documentation_markdown(
            path,
            framework=framework,
            concise=True,
            http_service=ctx.services.http,
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except PermissionError:
        return CliResult("Apple Docs index read blocked by host policy.", status=1)
    return CliResult(redact_text_with_service(output, ctx.services.redaction), status=0)


@commands_plugin.cli_command(
    "apple-docs vectors",
    description="Download, SHA-256 verify, and hydrate 118,255 768-d gemini-embedding-2 vectors from GitHub Releases",
)
def cli_vectors(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    try:
        out = run_slash_query("vectors", services=ctx.services)
    except Exception as exc:
        return CliResult(f"Vector hydration failed: {exc}", status=1)
    return CliResult(out, status=0)
