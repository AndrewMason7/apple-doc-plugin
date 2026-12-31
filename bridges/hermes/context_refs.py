"""Hermes SDK `@apple:` context reference provider."""

from __future__ import annotations

import asyncio
from typing import List, Optional

from hermes_sdk import Plugin
from hermes_sdk.providers import ContextCompletionItem, ContextReferenceProvider

from .native_engine import CROSS_FRAMEWORK_IDIOMS, get_native_engine

context_refs_plugin = Plugin()


class AppleDocsContextReferenceProvider(ContextReferenceProvider):
    prefix = "apple"
    description = (
        "Offline Apple Developer Documentation symbol or React/Android idiom "
        "(@apple:NavigationSplitView)"
    )

    async def autocomplete(
        self, query: str, *, limit: int = 10
    ) -> List[ContextCompletionItem]:
        def _lookup() -> List[ContextCompletionItem]:
            eng = get_native_engine()
            q = (query or "").strip()
            items: List[ContextCompletionItem] = []
            if not q:
                defaults = [
                    ("NavigationSplitView", "SwiftUI · struct — Multi-column split view"),
                    ("interactiveDismissDisabled", "SwiftUI · method — Prevent sheet swipe dismiss"),
                    ("Observable", "Observation · macro — Reactive model macro"),
                    ("ModelContainer", "SwiftData · class — Persistence container"),
                    ("useEffect", "React -> SwiftUI idiom (.task / .onAppear)"),
                ]
                for sym, meta in defaults[:limit]:
                    items.append(
                        ContextCompletionItem(text=f"@apple:{sym}", display=sym, meta=meta)
                    )
                return items

            q_low = q.lower()
            for m in CROSS_FRAMEWORK_IDIOMS:
                if q_low in m["idiom"].lower() or any(
                    q_low in a.lower() for a in m.get("aliases", [])
                ):
                    tok = m["idiom"].split()[0]
                    items.append(
                        ContextCompletionItem(
                            text=f"@apple:{tok}",
                            display=f"{m['idiom']} ({m['ecosystem']} -> Apple)",
                            meta=", ".join(m["appleSymbols"][:2]),
                        )
                    )
                    if len(items) >= 3:
                        break

            res = eng.search_symbols_data(q, max_results=max(limit - len(items), 4))[
                "results"
            ]
            for r in res:
                clean_title = (
                    r["title"]
                    .split("(", 1)[0]
                    .replace("func ", "")
                    .replace("var ", "")
                    .strip()
                )
                target = f"{r['framework']}/{clean_title}"
                if " " in target:
                    target = r["path"].lstrip("/")
                items.append(
                    ContextCompletionItem(
                        text=f"@apple:{target}",
                        display=r["title"][:60],
                        meta=f"{r['framework']} · {r['kind']}",
                    )
                )
                if len(items) >= limit:
                    break
            return items

        return await asyncio.to_thread(_lookup)

    async def expand(self, target: str) -> Optional[str]:
        clean = (target or "").strip().strip("'\"`")
        if not clean:
            return None

        def _resolve() -> str:
            eng = get_native_engine()
            has_fw_slash = (
                "/" in clean
                and not clean.lower().startswith("documentation/")
                and not clean.startswith("/")
            )

            # 1. Resolve offline candidates first (zero network I/O).
            resolved_args: Optional[tuple[str, Optional[str]]] = None
            if has_fw_slash:
                fw, sym = clean.split("/", 1)
                if eng.resolve_symbol(sym, framework=fw).get("status") == "resolved":
                    resolved_args = (sym, fw)

            if resolved_args is None:
                if eng.resolve_symbol(clean).get("status") == "resolved":
                    resolved_args = (clean, None)

            # 2. Fetch at most ONCE with live DocC enrichment and render purely.
            if resolved_args is not None:
                sym_arg, fw_arg = resolved_args
                doc = eng.get_documentation_data(
                    sym_arg, framework=fw_arg, concise=True, allow_network=True
                )
                if doc.get("ok"):
                    return eng.render_documentation_markdown(doc, concise=True)
            elif "/" in clean:
                if has_fw_slash:
                    fw, sym = clean.split("/", 1)
                    doc = eng.get_documentation_data(
                        sym, framework=fw, concise=True, allow_network=True
                    )
                else:
                    doc = eng.get_documentation_data(
                        clean, concise=True, allow_network=True
                    )
                if doc.get("ok"):
                    return eng.render_documentation_markdown(doc, concise=True)

            sem = eng.semantic_search_data(clean, max_results=5)
            return eng.format_search_markdown(sem, semantic=True)

        return await asyncio.to_thread(_resolve)


context_refs_plugin.provider(AppleDocsContextReferenceProvider())
