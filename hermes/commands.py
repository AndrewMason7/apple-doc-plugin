"""Hermes SDK slash command (`/apple-docs`) and CLI subcommands (`hermes apple-docs ...`)."""

from __future__ import annotations

from typing import Mapping

from hermes_sdk import CliArgument, CliContext, CliResult, Plugin
from hermes_sdk.commands import CliValue, CommandContext

from .native_engine import CROSS_FRAMEWORK_IDIOMS, get_native_engine

commands_plugin = Plugin()


def run_slash_query(raw_args: str = "") -> str:
    """Execute `/apple-docs` subcommand logic against the local SQLite engine."""
    engine = get_native_engine()
    text = (raw_args or "").strip()
    if not text or text.lower() == "demo":
        return engine.run_showcase_demo()["markdown"]

    parts = text.split(None, 1)
    sub = parts[0].lower()
    rest = parts[1].strip() if len(parts) > 1 else ""

    if sub in ("status", "info", "version"):
        return engine.format_version_markdown()

    if sub in ("index", "index_info", "indexinfo"):
        return engine.format_index_info_markdown()

    if sub in ("frameworks", "tech", "discover"):
        return engine.format_discover_markdown(query=rest)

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
        data = engine.semantic_search_data(query=rest, max_results=6)
        return engine.format_search_markdown(data, semantic=True)

    if sub in ("doc", "symbol"):
        if not rest:
            return "Usage: `/apple-docs doc <SymbolName or /documentation/framework/symbol>`"
        return engine.format_documentation_markdown(path=rest, concise=True)

    if sub == "diagnose":
        sample = rest or (
            "warning: 'NavigationView' was deprecated in iOS 16.0\n"
            "error: value of type 'some View' has no member 'navigationBarItems'"
        )
        diag = engine.diagnose_compiler_output("swift build", sample, returncode=1)
        return (
            diag["annotation"]
            or "No deprecated or unknown Apple symbols detected in input."
        )

    if sub == "search":
        q = rest or "NavigationSplitView"
        return engine.format_search_markdown(
            engine.search_symbols_data(query=q, max_results=8),
            semantic=False,
        )

    return engine.format_search_markdown(
        engine.semantic_search_data(query=text, max_results=8),
        semantic=True,
    )


@commands_plugin.command(
    "apple-docs",
    description=(
        "Search 95.9k offline Apple SDK symbols, translate React/Android idioms, "
        "or run `/apple-docs demo`"
    ),
    args_hint="[demo | status | idiom <term> | doc <symbol> | search <query>]",
)
def handle_slash_command(ctx: CommandContext, raw_args: str = "") -> str:
    return run_slash_query(raw_args)


@commands_plugin.cli_command(
    "apple-docs demo",
    description="Run zero-API-key benchmark across search, idioms, and compiler diagnostics",
)
def cli_demo(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    return CliResult(run_slash_query("demo"), status=0)


@commands_plugin.cli_command(
    "apple-docs status",
    description="Show offline SQLite symbol count, frameworks, and engine health",
)
def cli_status(ctx: CliContext, args: Mapping[str, CliValue]) -> CliResult:
    return CliResult(run_slash_query("status"), status=0)


@commands_plugin.cli_command(
    "apple-docs search",
    description="Search 95,899 offline Apple SDK symbols (supports * wildcards)",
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
    output = eng.format_search_markdown(
        eng.search_symbols_data(query, framework=framework, max_results=10),
        semantic=False,
    )
    return CliResult(output, status=0)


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
    return CliResult(run_slash_query(f"idiom {query}".strip()), status=0)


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
    output = eng.format_documentation_markdown(path, framework=framework, concise=True)
    return CliResult(output, status=0)
