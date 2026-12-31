"""
Apple Developer Documentation Plugin for Hermes Agent (hermes_sdk).

Modular plugin root assembling:
1. `tools.py` — 6 native tools (`apple_docs` toolset): sub-5ms Python SQLite FTS5 +
   Cross-Framework Idiom RRF over 95,899 Apple SDK symbols, with optional 768-d Node vector upgrade.
2. `hooks.py` — `terminal.transform_output` compiler diagnostic grounding hook for failed
   `swift build` / `swift test` / `swiftc` / `xcodebuild` commands.
3. `commands.py` — `/apple-docs` slash command and `hermes apple-docs` CLI subcommands.
4. `context_refs.py` — `@apple:` ContextReferenceProvider with live FTS5 + idiom autocomplete.
5. Bundled `apple-docs` skill and bounded `apple-docs-directives` system-prompt guidance.
"""

from __future__ import annotations

from pathlib import Path

from hermes_sdk import Plugin
from hermes_sdk.services import SetupContext

from . import native_engine as _native_engine
from .commands import commands_plugin
from .context_refs import context_refs_plugin
from .hermes_bridge import close_bridge
from .hooks import hooks_plugin
from .tools import tools_plugin

try:
    from .native_engine import close_native_engine
except ImportError:
    close_native_engine = None  # type: ignore[assignment]

_SYSTEM_PROMPT_GUIDANCE = (
    "Apple Developer Documentation (`apple-doc-plugin`): 95,899 offline symbols across 30 Apple frameworks. "
    "Users can attach docs inline with `@apple:<symbol-or-idiom>` or run `/apple-docs demo`. "
    "On Hermes Desktop, after verifying an Apple API via `get_documentation` or `semantic_search`, "
    "you may render an interactive API card inline in your reply by placing "
    '`::apple-doc{title="SymbolName" framework="SwiftUI" kind="struct" path="/documentation/swiftui/symbolname" summary="Short summary"}` '
    "on its own line."
)

_DEFAULT_SKILL_DESCRIPTION = (
    "Search Apple Developer Documentation, verify SwiftUI/SwiftData/UIKit/AppKit APIs, "
    "and ground modern Swift 6+ platform implementations."
)


def _read_skill_description() -> str:
    skill_path = Path(__file__).resolve().parents[2] / "skills" / "apple-docs" / "SKILL.md"
    if not skill_path.is_file():
        return _DEFAULT_SKILL_DESCRIPTION
    try:
        for line in skill_path.read_text(encoding="utf-8").splitlines():
            if line.startswith("description:"):
                parsed = line.split(":", 1)[1].strip().strip("'\"")
                if parsed:
                    return parsed
                break
    except OSError:
        pass
    return _DEFAULT_SKILL_DESCRIPTION


plugin = Plugin()
plugin.include(tools_plugin)
plugin.include(hooks_plugin)
plugin.include(commands_plugin)
plugin.include(context_refs_plugin)

plugin.system_prompt_section(
    "apple-docs-directives",
    _SYSTEM_PROMPT_GUIDANCE,
    max_chars=600,
)
plugin.skill(
    "apple-docs",
    "skills/apple-docs/SKILL.md",
    description=_read_skill_description(),
)


@plugin.setup
def setup(ctx: SetupContext) -> None:
    """Bind per-profile cleanup so unload/reload cleanly terminates any spawned Node MCP bridge and native engine."""
    profile = getattr(ctx.services, "profile", "default") or "default"

    def _cleanup() -> None:
        try:
            close_bridge(profile)
        finally:
            closer = close_native_engine or getattr(_native_engine, "close_native_engine", None)
            if callable(closer):
                closer()

    ctx.on_cleanup(_cleanup)


__all__ = ["plugin"]
