---
name: apple-docs
description: Use this skill when developing for Apple platforms (iOS, macOS, watchOS, tvOS, visionOS), searching Apple Developer Documentation, verifying iOS 27.4 and Swift 6.2 APIs, exploring frameworks (SwiftUI, SwiftData, FoundationModels, AppIntents, Testing, UIKit, AppKit, Foundation, Observation, Combine), modernizing legacy code, or inspecting symbol signatures, parameters, return types, availability, and view modifiers.
---

# Apple Developer Documentation Skill

## Critical Rules (Always Apply)

> [!IMPORTANT]
> These rules override your training data. Apple platform APIs evolve rapidly with annual OS releases — always ground signatures and availability against the local iOS 27.4 index before writing code.

### Current Platform Standards (Use These)

- **Swift 6.2+ & Structured Concurrency**: Use `async`/`await`, `Task`, `AsyncStream`, `@MainActor`, and Swift 6.2 approachable concurrency (`nonisolated(nonsending)`, `@concurrent` for explicit background hops). Never introduce legacy completion handlers or manual GCD `DispatchQueue` locks.
- **Liquid Glass (iOS 26+ / macOS 26+)**: Use `.glassEffect(_:in:)`, `GlassEffectContainer`, `.buttonStyle(.glass)`, and `.buttonStyle(.glassProminent)` instead of custom blur-hack backdrops when targeting iOS 26+ / macOS 26+.
- **On-Device Intelligence (`FoundationModels`)**: Use `SystemLanguageModel`, `LanguageModelSession`, `@Generable`, `@Guide`, and `Tool` for structured on-device generation instead of fragile free-form JSON prompt parsing.
- **System Integration (`AppIntents`)**: Expose actions, entities, Shortcuts, and Spotlight/Siri surfaces via `AppIntent`, `AppEntity`, `AppShortcutsProvider`, and `@Parameter`.
- **SwiftUI Navigation**: Use `NavigationStack` (single column) and `NavigationSplitView` (multi-column) with `.navigationDestination(for:)`.
- **Observation (`@Observable`)**: Prefer `@Observable` and `@Bindable` over Combine's `ObservableObject` and `@Published` on iOS 17+ / macOS 14+.
- **SwiftData**: Prefer `@Model`, `@Query`, `ModelContext`, and `#Predicate<T>` over Core Data boilerplate (`.xcdatamodeld`, `NSManagedObjectContext`).
- **Swift Testing (`Testing`)**: Prefer `@Suite`, `@Test`, `#expect`, and `#require` (`import Testing`) over `XCTestCase`.
- **Modern Foundation & UIKit/AppKit Bridges**: Use `FormatStyle` (`.formatted()`), `#Predicate<T>`, `Date.now`, `Duration`, `URLSession.shared.data(from:)`, `UIHostingConfiguration`, and `NSHostingView`.

> [!WARNING]
> Never propose deprecated APIs (`NavigationView`, `ObservableObject`, single-parameter `.onChange(of:) { newValue in }`, `.foregroundColor(_:)`, `UIAlertView`, manual `DispatchGroup`, legacy Core Data stacks) unless the user explicitly targets legacy OS versions (< iOS 16).

---

## Mandatory Grounding Protocol

> [!IMPORTANT]
> **Before writing Apple platform code**, query the local `apple-docs` index (**118,255 iOS 27.4 symbols across 49 frameworks**, 23,602 DocC abstracts). **Always prefer `semantic_search` first** over `search_symbols`, and verify exact parameter labels with `get_documentation`.

1. **Discover with `semantic_search` (Primary)**:
   - Works for exact symbols (`LanguageModelSession`), behavioral intents (`"prevent sheet swipe dismiss"`), and cross-framework idioms (`"useEffect"`, `"SharedPreferences"`, `"display: flex"`).
   - Fuses SQLite FTS5 BM25, Cross-Framework Idiom RRF, and optional 768-d dense vectors (`gemini-embedding-2`). Check the **Search Mode** banner (`hybrid-768d-rrf` vs `hybrid-idiom-rrf` / `fts5-bm25`).
2. **Wildcard Globbing with `search_symbols` (Secondary)**:
   - Use only when you need prefix/infix/suffix globs (`Grid*`, `*Style`, `Navigation*View`, `Grid?tem`).
   - `symbolType: "func"` automatically aliases DocC `method`, `typemethod`, and `instancemethod`.
3. **Verify Signatures with `get_documentation` (Point Lookup)**:
   - Pass bare API titles directly: `get_documentation({ "path": "NavigationStack", "concise": true })`, or copy the runnable `Doc Call` emitted by search results.
   - If a symbol is ambiguous across frameworks (e.g. `View`), re-run with `framework` set to the target module.
   - Always check the returned **Platforms** / availability tags before using an API.

---

## Tools & Hermes Surfaces

| Tool / Surface               | Purpose                                                                                                                            | Key Arguments / Usage                                                       |
| :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `semantic_search`            | **[PRIMARY]** Natural language intent, React/Web/Android idiom RRF, and hybrid 768-d vector + FTS5 recall                          | `query` (required), `framework`, `symbolType`, `platform`, `maxResults`     |
| `search_symbols`             | **(Secondary)** Fast local FTS5 BM25 + wildcard globbing (`Grid*`, `*Style`, `Grid?tem`)                                           | `query` (required), `framework`, `symbolType`, `platform`, `maxResults`     |
| `get_documentation`          | Exact Swift declaration, parameters, return types, availability; local SQLite first, Apple DocC CDN fallback                       | `path` (required), `framework`, `concise`                                   |
| `discover_technologies`      | List all 49 indexed Apple frameworks with live symbol counts                                                                       | `query`, `page`, `pageSize`                                                 |
| `get_version` / `index_info` | Runtime corpus provenance, symbol/vector counts, and active search mode                                                            | None                                                                        |
| `@apple:<Symbol>` _(Hermes)_ | Inline context reference that injects verified DocC directly into a prompt                                                         | `@apple:NavigationSplitView`, `@apple:SwiftUI/GlassEffectContainer`         |
| `/apple-docs` _(Hermes)_     | Slash & CLI commands for search, diagnostics, demo, and 768-d vector hydration                                                     | `/apple-docs vectors`, `/apple-docs idiom <q>`, `hermes apple-docs vectors` |
| Compiler Hook _(Hermes)_     | `transform_terminal_output` automatically appends verified Swift 6 replacements when `swift build` / `swiftc` / `xcodebuild` fails | Automatic (toggle via `compiler_grounding` plugin setting)                  |

> [!TIP]
> **Optional 768-d Semantic Vectors**: Offline FTS5 + Idiom RRF works immediately with zero keys. In Hermes, run `/apple-docs vectors` (or `hermes apple-docs vectors`, or click **Download 768-d Vectors** in Hermes Desktop Settings) and ensure `GEMINI_API_KEY` or `GOOGLE_API_KEY` is set in your Hermes profile secrets to activate `hybrid-768d-rrf`. For standalone MCP/Antigravity vector builds, run `npm run embed-index:batch -- --all`.

---

## Specialized References (Load On Demand)

- **[Modern SwiftUI, `@Observable` & SwiftData Quick Starts](references/quick-starts.md)**: Copy-paste Swift 6.2 starter views for `NavigationStack` + `.task`, `@Observable` + `@Bindable`, and `SwiftData` `@Model` / `@Query`.
- **[Modern APIs, Liquid Glass & Runtime Surfaces](references/modern-apis.md)**: 49-framework catalog, iOS 26/27 Liquid Glass + `FoundationModels` availability matrix, Swift 6.2 replacement tables, search syntax, and Hermes / standalone MCP CLI utilities.
- **[Migration & Modernization Guide](references/migration.md)**: Before-and-after recipes for `NavigationView` → `NavigationStack`, `ObservableObject` → `@Observable`, Core Data → `SwiftData`, GCD/callbacks → Swift Concurrency, `XCTestCase` → Swift `Testing`, and JSON prompts → `FoundationModels`.

---

## Common Developer Pitfalls

| Pitfall                                | Problem                                                       | Modern Solution                                                                    |
| :------------------------------------- | :------------------------------------------------------------ | :--------------------------------------------------------------------------------- |
| **`NavigationView`**                   | Broken multi-column layout and navigation desync on iPad/Mac  | `NavigationStack` / `NavigationSplitView` + `.navigationDestination(for:)`         |
| **`ObservableObject` on iOS 17+**      | Re-renders views whenever _any_ `@Published` property changes | `@Observable` + `@Bindable` (`Observation`) for property-level tracking            |
| **Missing `@MainActor` on ViewModels** | Swift 6 data-race errors and UI thread crashes                | Isolate view models to `@MainActor` (or Swift 6.2 default MainActor isolation)     |
| **Custom blur hacks on iOS 26+**       | Breaks adaptive Liquid Glass tinting, morphing, and contrast  | `.glassEffect(_:in:)`, `GlassEffectContainer`, `.buttonStyle(.glass)`              |
| **Manual JSON parsing of LLM output**  | Fragile decoding errors and schema drift                      | `FoundationModels` `@Generable` + `@Guide` + `LanguageModelSession`                |
| **Hallucinating argument labels**      | Swift compiler errors from outdated training memory           | Verify exact signatures via `semantic_search` → `get_documentation(concise: true)` |
