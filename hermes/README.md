# Apple Developer Documentation Studio (`apple-doc-plugin`)

**Offline-first Apple Developer Documentation suite for Hermes Agent: 95,899 Apple SDK symbols across 30 frameworks, sub-5ms pure-Python SQLite FTS5 search, React/Web/Android-to-SwiftUI Idiom RRF, automatic `swift build` compiler diagnostic grounding hook, `@apple:` context references, and a native Hermes Desktop Studio.**

Built on the official **Hermes Python SDK (`hermes_sdk`)** & **Hermes Desktop SDK (`@hermes/plugin-sdk`)** · Requires Hermes Agent `>=1.1.0` · macOS, Linux, and Windows · **Zero API keys, zero Node.js dependency, zero subprocesses.**

## Quick Start

1. Install and enable `apple-doc-plugin`, then run **`/apple-docs demo`** in any Hermes chat (or `hermes apple-docs demo` in CLI).
2. Open **Apple Docs** in the Hermes Desktop sidebar (`/apple-docs`) or **Settings → Plugins → Apple Docs: Semantic Search** to explore all 95,899 symbols, the Cross-Framework Idiom Rosetta Stone, and the Xcode Compiler Error Lab.
3. Type **`@apple:NavigationSplitView`** or **`@apple:useEffect`** in any Hermes prompt to expand verified Apple DocC declarations straight into context.

## Hermes Surfaces

- **6 Native Agent Tools (`apple_docs` toolset):** `search_symbols`, `semantic_search`, `get_documentation`, `discover_technologies`, `get_version`, `index_info` (`@plugin.tool`)
- **Compiler Diagnostic Grounding Hook:** `@plugin.on(terminal.transform_output)` appends verified Apple DocC replacements when `swift build`, `swift test`, `swiftc`, or `xcodebuild` exits non-zero.
- **`@apple:` Context Reference Provider:** `plugin.provider(AppleDocsContextReferenceProvider())` with live FTS5 + cross-framework idiom autocomplete.
- **Slash & CLI Commands:** `/apple-docs [demo|status|idiom|doc|search]` and `hermes apple-docs demo|status|search|idiom|doc`.
- **Desktop Studio & Dashboard API:** `desktop/plugin.js` (`@hermes/plugin-sdk`) + `dashboard/plugin_api.py` mounted at `/api/plugins/apple-doc-plugin/`.
- **Bundled Skill:** `skills/apple-docs/SKILL.md` (`plugin.skill`).

## Configuration (`config.yaml`)

| Setting              | Type   | Default | Description                                                                                                            |
| :------------------- | :----- | :------ | :--------------------------------------------------------------------------------------------------------------------- |
| `compiler_grounding` | `bool` | `true`  | Append verified Apple DocC migration hints when `swift build`, `swift test`, `swiftc`, or `xcodebuild` exits non-zero. |

## Security & Behavior Disclosure (Catalog Rule 13)

- **Surfaces registered:** 6 tools, 1 hook (`transform_terminal_output`), 1 slash command (`/apple-docs`), 5 CLI subcommands, 1 context reference (`@apple:`), 1 bounded system-prompt snippet (`apple-docs-directives`), 1 skill (`apple-docs`), 1 FastAPI router (`dashboard/plugin_api.py`), and 1 Desktop bundle (`desktop/plugin.js` using strictly `@hermes/plugin-sdk` and `react`, storing only non-secret UI preferences in `ctx.storage`).
- **Filesystem access:** Reads its own shipped `data/apple-docs.db` in read-only URI mode (`?mode=ro`). Writes zero files during Hermes operation.
- **Network calls:** `search_symbols`, `semantic_search`, `discover_technologies`, `get_version`, `index_info`, `/apple-docs demo`, and `transform_terminal_output` are **100% offline**. Only `get_documentation` (and Desktop Studio symbol lookup with `live=true`) performs an HTTPS `GET` to `https://developer.apple.com/tutorials/data/documentation/<symbol>.json` (strictly allowlisted DocC path, `developer.apple.com` only, redirects and ambient proxies disabled, 2.5s timeout, 2 MiB cap), falling back to SQLite if unreachable.
- **Subprocesses & credentials:** Spawns **no subprocesses** and uses **no credentials or API keys**.
- **Telemetry:** None.

## License

[MIT](LICENSE) © 2026 Andrew Mason
