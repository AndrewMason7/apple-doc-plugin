# Apple Developer Documentation Studio (`apple-doc-plugin`)

![Hermes Apple Docs Studio Banner](assets/banner.jpg)

**Offline-first Apple Developer Documentation suite for Hermes Agent: 118,255 Apple SDK symbols (iOS 27.4) across 49 frameworks, sub-5ms SQLite FTS5 search, React/Web/Android-to-SwiftUI Idiom RRF, automatic `swift build` compiler diagnostic grounding hook, `@apple:` context references, and a native Hermes Desktop Studio.**

Built on the official **Hermes Python SDK (`hermes_sdk`)** & **Hermes Desktop SDK (`@hermes/plugin-sdk`)** · Self-contained Hermes catalog package in [`hermes/`](hermes/) (`subdir: hermes`) · Requires Hermes Agent `>=1.1.0` · macOS, Linux, and Windows · Zero API keys, zero Node.js dependency, zero shipped binaries.

> **Quick Start (zero API keys, zero Node setup needed):**
>
> 1. Install and enable `apple-doc-plugin`, then run **`/apple-docs demo`** in any Hermes chat (or `hermes apple-docs demo` in CLI). It benchmarks wildcard FTS5 globbing (`Navigation*View`), React-to-SwiftUI idiom RRF (`useEffect` $\rightarrow$ `.task(id:_:)`), behavioral recall (`"prevent sheet swipe dismiss"` $\rightarrow$ `interactiveDismissDisabled(_:)`), and live compiler diagnostic grounding in **~85 ms**, rendering interactive `::apple-doc{...}` cards inline in Hermes Desktop.
> 2. Open ** Apple Docs** in the Hermes Desktop sidebar (`/apple-docs`) or **Settings → Plugins → Apple Docs: Semantic Search** to explore all 118,255 symbols, the Cross-Framework Idiom Rosetta Stone, the Xcode Compiler Error Lab, and hybrid embedding preferences.
> 3. Type **`@apple:NavigationSplitView`** or **`@apple:useEffect`** in any Hermes prompt to expand verified Apple DocC declarations straight into context.

---

## Why a Hermes Plugin (and Not a Prompt or Skill)

| Hermes Surface                                    | Registered Via                                                                        | What It Does That a Skill Cannot                                                                                                                                                                                                                                                                        |
| :------------------------------------------------ | :------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Desktop Workspace Studio (`/apple-docs`)**      | `ROUTES_AREA` + `SIDEBAR_NAV_AREA` + `ctx.registerSettingsPage` (`desktop/plugin.js`) | Full master-detail explorer over 118,255 symbols, interactive React/CSS/Android Rosetta Stone, live Xcode compiler error simulator, and Semantic Search settings page backed by `/api/plugins/apple-doc-plugin/*`.                                                                                      |
| **Inline Transcript Cards (`::apple-doc{...}`)**  | `TRANSCRIPT_DIRECTIVE_AREA`                                                           | Renders native interactive Apple API cards directly inside assistant messages with availability pills, 1-click `@apple:` citation, and DocC links.                                                                                                                                                      |
| **Dockable Right Inspector + Statusbar + `⌘K`**   | `PANES_AREA`, `STATUSBAR_AREAS.right`, `PALETTE_AREA`                                 | Persistent side-by-side API lookup drawer next to active coding sessions plus `⌘K` palette triggers.                                                                                                                                                                                                    |
| **Automatic Compiler Grounding Hook**             | `@plugin.on(terminal.transform_output)`                                               | Intercepts failed `swift build`, `swift test`, `swiftc`, and `xcodebuild` runs (`returncode != 0`), extracts deprecated/missing Apple symbols (`NavigationView`, `navigationBarItems`, `foregroundColor`, etc.), and appends verified replacements in **~3.5 ms** before the LLM wastes turns guessing. |
| **`@apple:` Context Reference Provider**          | `plugin.provider(AppleDocsContextReferenceProvider())`                                | Adds `@apple:<symbol-or-idiom>` with live SQLite FTS5 + Idiom autocomplete across CLI, TUI, Desktop, and gateway chats.                                                                                                                                                                                 |
| **`/apple-docs` Slash & `hermes apple-docs` CLI** | `@plugin.command` + `@plugin.cli_command`                                             | Zero-LLM-cost instant lookup (`/apple-docs demo`, `/apple-docs idiom SharedPreferences`, `/apple-docs doc NavigationSplitView`).                                                                                                                                                                        |
| **6 Native Agent Tools + Bundled Skill**          | `@plugin.tool(toolset="apple_docs")` + `plugin.skill`                                 | Sub-5ms Python `sqlite3` FTS5 fast-path (`semantic_search`, `search_symbols`, `get_documentation`, `discover_technologies`, `get_version`, `index_info`) with optional 768-d dense vector upgrade.                                                                                                      |

---

## Desktop Studio Preview

![Apple Docs Studio Explorer](assets/screenshots/studio-explorer.svg)

![Cross-Framework Idiom Rosetta Stone and Compiler Grounding Lab](assets/screenshots/idiom-and-compiler-lab.svg)

![Inline Transcript Directive Cards and @apple References](assets/screenshots/inline-directive-cards.svg)

---

## Cross-Framework Idiom & Behavioral Recall

Developers and AI models frequently reason in React, CSS, or Android mental models, or describe desired UI behaviors rather than exact Apple symbol identifiers:

| Query / Mental Model                     | Naive Keyword Search | What `apple-doc-plugin` Returns                                         |
| :--------------------------------------- | :------------------- | :---------------------------------------------------------------------- |
| _"prevent sheet swipe dismiss"_          | 0 matches            | `interactiveDismissDisabled(_:)` (`SwiftUI`)                            |
| _"React useEffect equivalent"_           | 0 matches            | `task(id:priority:_:)`, `onAppear(perform:)`, `onChange(of:initial:_:)` |
| _"SharedPreferences"_ / _"localStorage"_ | 0 matches            | `@AppStorage`, `@SceneStorage`, `UserDefaults`                          |
| _"display: flex"_                        | 0 matches            | `HStack`, `VStack`, `ZStack`, `Spacer`, `Layout`                        |
| _"Android Room database"_                | Unrelated matches    | `@Model`, `ModelContainer`, `ModelContext`, `@Query` (`SwiftData`)      |
| _"dismiss keyboard on tap outside"_      | 0 matches            | `scrollDismissesKeyboardMode(_:)`, `@FocusState`                        |
| `Navigation*View` (wildcard)             | Literal failure      | `NavigationSplitView`, `NavigationView`                                 |

---

## Install & Usage in Hermes Agent

```bash
hermes plugins install apple-doc-plugin
hermes plugins enable apple-doc-plugin
```

### Slash Commands (In Any Hermes Session)

- `/apple-docs demo` — Run the 4-stage live benchmark + render inline `::apple-doc` cards
- `/apple-docs status` — Inspect offline symbol count, frameworks, and latency
- `/apple-docs idiom useEffect` — Translate React/Web/Android patterns to Swift 6 / SwiftUI
- `/apple-docs doc NavigationSplitView` — Fetch Swift declaration, availability, and parameters
- `/apple-docs search Grid*` — Wildcard FTS5 symbol search

### Inline `@apple:` Context References

Attach authoritative Apple documentation directly to any prompt:

- `Build a 3-column macOS document browser using @apple:NavigationSplitView`
- `Migrate this React component's @apple:useEffect and @apple:localStorage hooks to SwiftUI`
- `Store credentials securely in the Keychain with @apple:Security/SecItemAdd`

---

## Install & Usage in Google Antigravity (`agy`)

```bash
agy plugin validate .
agy plugin install .
```

Installing from the repository root activates the full native Antigravity v1 plugin bundle across Antigravity App, Antigravity CLI, and Antigravity IDE:

- **Eager Hot-Path MCP Tools (`apple-doc-plugin_apple-docs`)**: `semantic_search` and `get_documentation` load eagerly on Turn 1 while `search_symbols` (wildcard globbing), `discover_technologies`, `get_version`, and `index_info` load lazily on demand—plus MCP prompts (`scaffold-foundation-models`, `translate-idiom`, `scaffold-swiftdata`, `modernize-navigation`, `audit-deprecation`) and `apple-docs://status` / `apple-docs://frameworks` resources.
- **Upgrade-Safe `${PLUGIN_DATA}` Persistence**: On first launch via `${PLUGIN_ROOT}/bin/launcher.cjs`, the 118,255-symbol corpus atomically materializes into `${PLUGIN_DATA}/apple-docs.runtime.db` (or `data/apple-docs.runtime.db` / `$XDG_CACHE_HOME/apple-docs/apple-docs.runtime.db` in standalone mode) so local vectors and optional `${PLUGIN_DATA}/.env` settings survive plugin updates.
- **Bundled `apple-api-architect` Agent & Scoped Rules**: Adds the read-only `apple-api-architect` subagent (`agy --agent apple-api-architect`), a compact always-on `rules/AGENTS.md` tool router, and a glob-scoped `rules/swift-modernization.md` guardrail active only in Swift/Objective-C workspaces.

---

## Offline Index Coverage (118,255 Symbols · iOS 27.4)

The shipped plain-text UTF-8 gzipped JSONL corpus (`hermes/data/corpus.manifest.json` + 5 `symbols-*.jsonl.gz` shards, ~2.72 MiB total, zero binary SQLite blobs in git) atomically materializes a local SQLite FTS5 index on first query (into Hermes's `services.data_dir/apple-docs.db` or Node MCP's `data/apple-docs.runtime.db`) covering **118,255 symbols across 49 frameworks**:

| Framework                  | Symbols | Framework             |                                           Symbols |
| :------------------------- | ------: | :-------------------- | ------------------------------------------------: |
| **Swift**                  |  18,462 | **CoreData**          |                                             1,175 |
| **Foundation**             |  14,262 | **PhotosUI**          |                                             1,122 |
| **AppKit**                 |  13,959 | **Combine**           |                                             1,063 |
| **UIKit**                  |  12,832 | **CoreML**            |                                               802 |
| **Security**               |   7,329 | **FoundationModels**  |                                               795 |
| **SwiftUI**                |   7,254 | **AVKit**             |                                               707 |
| **RealityKit**             |   6,275 | **CryptoKit**         |                                               706 |
| **AVFoundation**           |   5,613 | **Charts**            |                                               596 |
| **AppIntents**             |   4,561 | **CoreLocation**      |                                               569 |
| **Metal**                  |   4,153 | **SwiftData**         |                                               552 |
| **WebKit**                 |   3,193 | **RegexBuilder**      |                                               462 |
| **Network**                |   1,978 | **WidgetKit**         |                                               330 |
| **Vision**                 |   1,913 | **UserNotifications** |                                               289 |
| **StoreKit**               |   1,544 | **Testing / TipKit**  |                                               406 |
| **AuthenticationServices** |   1,473 | **Cxx / ActivityKit** |                                               259 |
| **CloudKit / MapKit**      |   2,599 | _+ 16 more modules_   | _Observation, ImagePlayground, Translation, etc._ |

---

## Configuration (`config.yaml`)

| Setting              | Type   | Default | Description                                                                                                            |
| :------------------- | :----- | :------ | :--------------------------------------------------------------------------------------------------------------------- |
| `compiler_grounding` | `bool` | `true`  | Append verified Apple DocC migration hints when `swift build`, `swift test`, `swiftc`, or `xcodebuild` exits non-zero. |

_(The self-contained Hermes package in `hermes/` is 100% pure-Python stdlib — it requires no Node.js runtime, spawns no subprocesses, and reads no API keys. Standalone npm / Antigravity MCP installs at the repo root additionally support optional 768-d dense vector hydration into `data/apple-docs.runtime.db` or `$XDG_CACHE_HOME/apple-docs/apple-docs.runtime.db` via local GGUF, synchronous `GEMINI_API_KEY`, or 50%-off resumable `gemini-embedding-2` Batch API runs via `npm run embed-index:batch -- --all`.)_

---

## Security & Behavior Disclosure (Catalog Rule 13)

- **Self-contained Hermes directory (`subdir: hermes`):** Pins strictly to `hermes/` (`plugin.yaml`, pure-Python `hermes_sdk` modules, `dashboard/`, `desktop/plugin.js`, `skills/apple-docs/` including `SKILL.md` and `references/*.md`, and plain-text `data/corpus.manifest.json` + `data/symbols-*.jsonl.gz` shards), excluding `bin/launcher.cjs`, `src/`, `package.json`, `plugin.json`, `mcp_config.json`, `agents/`, `rules/`, and binary SQLite files.
- **Surfaces registered:** 6 tools (`search_symbols`, `semantic_search`, `get_documentation`, `discover_technologies`, `get_version`, `index_info`), 1 hook (`transform_terminal_output`), 1 slash command (`/apple-docs`), 5 CLI subcommands (`hermes apple-docs demo|status|search|idiom|doc`), 1 context reference (`@apple:`), 1 bounded system-prompt guidance snippet (`apple-docs-directives`), 1 skill (`apple-docs`), 1 profile-scoped FastAPI backend (`hermes/dashboard/plugin_api.py` via `dashboard_backend` under `/api/plugins/apple-doc-plugin/`), and 1 Desktop bundle (`hermes/desktop/plugin.js` using strictly `@hermes/plugin-sdk` and `react`, including a native Settings → Plugins page storing only non-secret preferences in `ctx.storage`).
- **Filesystem access & first-query cache:** Ships **zero binary SQLite files** — only plain-text `.jsonl.gz` shards (~2.72 MiB). Under Hermes (`hermes/`), plugin load performs zero I/O; on first query, the engine verifies SHA-256 digests and `services.policy.check_read`/`check_write`, atomically builds `apple-docs.db` inside Hermes's profile-scoped `services.data_dir` (`~/.hermes/plugin-data/apple-doc-plugin/apple-docs.db`), and opens it strictly in read-only URI mode (`?mode=ro`) thereafter (never writing to the plugin install directory). In standalone npm/MCP mode (repo root), the same shards materialize into `data/apple-docs.runtime.db` (falling back to `$XDG_CACHE_HOME/apple-docs/apple-docs.runtime.db` if the install folder is read-only) where optional dense vectors also hydrate.
- **Network calls:** `search_symbols`, `semantic_search`, `discover_technologies`, `get_version`, `index_info`, `/apple-docs demo`, and the `transform_terminal_output` compiler hook are **100% offline**. Only `get_documentation` (and Desktop Studio symbol selection with `live=true`) performs an HTTPS `GET` to `https://developer.apple.com/tutorials/data/documentation/<symbol>.json` routed via Hermes `services.http.request` (enforcing `PolicyService.check_fetch`, connect-time public-IP SSRF checks, zero redirects, 2.5s timeout, and a 2 MiB cap) to enrich offline metadata with full Swift declaration tokens, falling back to the local SQLite database if unreachable.
- **Subprocesses & credentials:** The Hermes plugin (`hermes/`) spawns **no subprocesses** and requires **no credentials**.
- **Telemetry:** None. No analytics, tracking, or third-party endpoints.
- **Prior art & pre-existing work:** Authored by Andrew Mason (`AndrewMason7`). Tool naming conventions originally inspired by `MightyDillah/apple-doc-mcp`; the 118,255-symbol iOS 27.4 plain-text corpus, lazy SQLite FTS5 materializer, cross-framework idiom RRF engine, Python native engine, compiler diagnostic hook, `@apple:` context reference provider, and Hermes Desktop Studio were built for `apple-doc-plugin`.

---

## License

[MIT](LICENSE) © 2026 Andrew Mason
