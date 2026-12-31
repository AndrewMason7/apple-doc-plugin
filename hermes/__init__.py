"""
Apple Developer Documentation Plugin for Hermes Agent (hermes_sdk).

Self-contained pure-Python Hermes plugin root assembling:
1. `tools.py` — 6 native tools (`apple_docs` toolset): sub-5ms Python SQLite FTS5 +
   Cross-Framework Idiom RRF over 118,255 Apple SDK symbols.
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

from .commands import commands_plugin
from .context_refs import context_refs_plugin
from .hooks import hooks_plugin
from .native_engine import close_native_engine, set_default_data_dir
from .tools import tools_plugin

_SYSTEM_PROMPT_GUIDANCE = (
    "Apple Developer Documentation (`apple-doc-plugin`): 118,255 offline symbols across 49 Apple frameworks. "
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
    skill_path = Path(__file__).resolve().parent / "skills" / "apple-docs" / "SKILL.md"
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
    """Bind profile data_dir lazily (zero I/O) and register cleanup for orderly unload/reload."""
    set_default_data_dir(getattr(ctx.services, "data_dir", None))
    ctx.on_cleanup(close_native_engine)


__all__ = ["plugin"]
