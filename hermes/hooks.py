"""Hermes SDK terminal output hook for Swift / Xcode compiler diagnostic grounding."""

from __future__ import annotations

import logging
import re

from hermes_sdk import HookContext, Plugin, terminal
from hermes_sdk.hooks import ReplaceOutput, TerminalOutput

from .native_engine import get_native_engine, redact_text_with_service

hooks_plugin = Plugin()
_logger = logging.getLogger(__name__)

_SWIFT_BUILD_CMD_RE = re.compile(r"(?:^|[;&|\s/])(?:swift|swiftc|xcodebuild)\b")
_MAX_OUTPUT_TAIL_CHARS = 16384


@hooks_plugin.on(terminal.transform_output)
def on_transform_terminal_output(
    ctx: HookContext,
    event: TerminalOutput,
) -> ReplaceOutput | None:
    """Append verified Apple DocC migration hints when Swift/Xcode builds exit non-zero."""
    try:
        if ctx.services.settings.get("compiler_grounding", True) is False:
            return None
    except Exception:
        _logger.debug("Failed to read compiler_grounding setting; defaulting to enabled", exc_info=True)

    if event.returncode in (None, 0) or not event.command or not event.output:
        return None
    if not _SWIFT_BUILD_CMD_RE.search(event.command):
        return None

    tail = event.output[-_MAX_OUTPUT_TAIL_CHARS:]
    if "[Apple DocC Grounding" in tail:
        return None

    try:
        diag = get_native_engine().diagnose_compiler_output(
            command=event.command,
            output=tail,
            returncode=event.returncode,
            policy_service=ctx.services.policy,
            data_dir=getattr(ctx.services, "data_dir", None),
        )
    except Exception:
        _logger.debug("Compiler diagnostic grounding failed", exc_info=True)
        return None

    if diag.get("matched") and diag.get("annotation"):
        safe_annotation = redact_text_with_service(
            str(diag["annotation"]),
            ctx.services.redaction,
        )
        return ReplaceOutput(f"{event.output.rstrip()}\n{safe_annotation}\n")
    return None
