# Apple Developer Documentation Studio (`apple-doc-plugin`)

![Apple Developer Documentation Studio Banner](https://raw.githubusercontent.com/AndrewMason7/apple-doc-plugin/34ae0a01e55e5a8ee4e31610303a459cf2328e32/assets/banner.jpg)

**Offline-first Apple Developer Documentation suite for Hermes Agent: 118,255 Apple SDK symbols (iOS 27.4) across 49 frameworks, sub-5ms pure-Python SQLite FTS5 search, React/Web/Android-to-SwiftUI Idiom RRF, automatic `swift build` compiler diagnostic grounding hook, `@apple:` context references, and a native Hermes Desktop Studio.**

Built on the official **Hermes Python SDK (`hermes_sdk`)** & **Hermes Desktop SDK (`@hermes/plugin-sdk`)** · Requires Hermes Agent `>=1.1.0` · macOS, Linux, and Windows · **Zero API keys, zero Node.js dependency, zero subprocesses, zero shipped binaries.**

## Quick Start

1. Install and enable `apple-doc-plugin`, then run **`/apple-docs demo`** in any Hermes chat (or `hermes apple-docs demo` in CLI).
2. Open **Apple Docs** in the Hermes Desktop sidebar (`/apple-docs`) or **Settings → Plugins → Apple Docs: Semantic Search** to explore all 118,255 symbols, the Cross-Framework Idiom Rosetta Stone, and the Xcode Compiler Error Lab.
3. Type **`@apple:NavigationSplitView`** or **`@apple:useEffect`** in any Hermes prompt to expand verified Apple DocC declarations straight into context.

## Hermes Surfaces

- **6 Native Agent Tools (`apple_docs` toolset):** `search_symbols`, `semantic_search`, `get_documentation`, `discover_technologies`, `get_version`, `index_info` (`@plugin.tool`)
- **Compiler Diagnostic Grounding Hook:** `@plugin.on(terminal.transform_output)` appends verified Apple DocC replacements when `swift build`, `swift test`, `swiftc`, or `xcodebuild` exits non-zero.
- **`@apple:` Context Reference Provider:** `plugin.provider(create_context_reference_provider)` with live FTS5 + cross-framework idiom autocomplete.
- **Slash & CLI Commands:** `/apple-docs [demo|status|idiom|doc|search]` and `hermes apple-docs demo|status|search|idiom|doc`.
- **Desktop Studio & Dashboard API:** `desktop/plugin.js` (`@hermes/plugin-sdk`) + `dashboard/plugin_api.py` mounted at `/api/plugins/apple-doc-plugin/`.
- **Bundled Skill:** `skills/apple-docs/SKILL.md` (`plugin.skill`).

## Configuration (`config.yaml`)

| Setting              | Type   | Default | Description                                                                                                            |
| :------------------- | :----- | :------ | :--------------------------------------------------------------------------------------------------------------------- |
| `compiler_grounding` | `bool` | `true`  | Append verified Apple DocC migration hints when `swift build`, `swift test`, `swiftc`, or `xcodebuild` exits non-zero. |

## Security & Behavior Disclosure (Catalog Rule 13)

- **Surfaces registered:** 6 tools (`apple_docs` toolset), 1 hook (`transform_terminal_output`), 1 slash command (`/apple-docs`), 5 CLI subcommands, 1 context reference provider factory (`@apple:`), 1 bounded system-prompt snippet (`apple-docs-directives`), 1 skill (`apple-docs`), 1 profile-scoped FastAPI backend (`dashboard/plugin_api.py` via `dashboard_backend`), and 1 Desktop bundle (`desktop/plugin.js` using strictly `@hermes/plugin-sdk` and `react`, storing only non-secret UI preferences in `ctx.storage` and cleaning up timers/listeners on unload).
- **Filesystem access & first-query cache:** Ships **zero binary SQLite files** — only plain-text UTF-8 gzipped JSONL shards (`data/corpus.manifest.json` + 5 `data/symbols-*.jsonl.gz` shards, ~2.72 MiB total, each `< 700 KiB`). Plugin load/setup performs **zero disk I/O**. On the **first query** (or after a corpus SHA-256 upgrade), the engine verifies every shard's SHA-256 and `os.path.realpath()` confinement, checks Hermes `services.policy.check_read()` and `services.policy.check_write()`, and atomically materializes a local SQLite FTS5 index (`apple-docs.db`, ~1 s) strictly inside Hermes's profile-scoped `services.data_dir` (`~/.hermes/plugin-data/apple-doc-plugin/apple-docs.db`) — never writing into the plugin install directory. All subsequent queries open that local cache strictly in read-only URI mode (`?mode=ro`) after `services.policy.check_read()`. Reads **zero ambient environment variables** and reads nothing outside its own plugin directory and `services.data_dir`.
- **Network calls:** `search_symbols`, `semantic_search`, `discover_technologies`, `get_version`, `index_info`, `/apple-docs demo`, and `transform_terminal_output` are **100% offline**. Only `get_documentation`, `/apple-docs doc`, `@apple:` expansion, and Desktop Studio `/doc?live=true` perform an HTTPS `GET` to `https://developer.apple.com/tutorials/data/documentation/<symbol>.json` routed strictly through Hermes `services.http.request` (enforcing `PolicyService.check_fetch` website blocklists, connect-time public-IP SSRF checks, zero redirects, 2.5s timeout, and a 2 MiB response cap), falling back cleanly to the offline SQLite index if blocked or unreachable. Desktop UI external browser links are strictly allowlisted to `https://developer.apple.com` and `https://aistudio.google.com/` via `ctx.os.openExternal` on explicit user click only.
- **Output redaction & injection defenses:** Tool responses, slash/CLI outputs, `@apple:` expansions, compiler-grounding annotations, and Dashboard `/diagnose` + `/doc` responses pass through Hermes `services.redaction` (`redact` / `redact_value`). External DocC content is labeled untrusted reference text and scrubbed of invisible/bidi Unicode control characters and forged `::apple-doc{...}` directives.
- **Subprocesses, background daemons & credentials:** Spawns **no subprocesses**, runs **no background daemons**, and reads or stores **no credentials or API keys**.
- **Telemetry:** None.

## License

[MIT](LICENSE) © 2026 Andrew Mason
