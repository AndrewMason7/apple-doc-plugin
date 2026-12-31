# Apple Modern APIs & Framework Reference Guide (iOS 27.4 Corpus)

This reference summarizes the 49 indexed Apple SDK frameworks and modules (118,255 symbols, 23,602 DocC abstracts), platform availability floors, and modern replacement patterns for legacy APIs.

---

## 1. Core Framework Catalog

The local `apple-docs` SQLite FTS5 index covers 35 primary Apple SDK frameworks plus 14 cross-referenced system modules:

| Framework                         | Primary Scope & Role                                       | Recommended Modern Patterns                                                                                                                             |
| :-------------------------------- | :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **SwiftUI**                       | Declarative user interfaces across all Apple platforms     | `NavigationStack`, `NavigationSplitView`, `GlassEffectContainer`, `.glassEffect(_:in:)`, `.buttonStyle(.glass)`, `Grid`, `Table`, `.task`, `.inspector` |
| **FoundationModels**              | On-device foundation model generation & tool calling       | `SystemLanguageModel`, `LanguageModelSession`, `@Generable`, `@Guide`, `Tool`                                                                           |
| **AppIntents**                    | System actions, Siri, Spotlight, Shortcuts, widgets        | `AppIntent`, `AppEntity`, `AppShortcutsProvider`, `@Parameter`, `IntentDialog`                                                                          |
| **SwiftData**                     | Modern Swift-native persistence & schema modeling          | `@Model`, `@Query`, `ModelContainer`, `ModelContext`, `#Predicate`                                                                                      |
| **Observation**                   | Fine-grained property invalidation tracking (iOS 17+)      | `@Observable`, `@Bindable`, `@Environment`                                                                                                              |
| **Testing**                       | Macro-powered Swift unit & parameterized testing           | `@Suite`, `@Test`, `#expect`, `#require`, `Confirmation`                                                                                                |
| **Foundation**                    | Core types, formatting, networking, localization, file I/O | `URLSession.shared.data(from:)`, `FormatStyle`, `Predicate`, `Date.now`, `Duration`                                                                     |
| **UIKit**                         | iOS/tvOS/visionOS imperative UI and system bridging        | `UIHostingConfiguration`, `UICollectionViewCompositionalLayout`, `UIContentUnavailableConfiguration`                                                    |
| **AppKit**                        | macOS desktop UI and windowing integration                 | `NSHostingView`, `NSMenuItem`, modern window/toolbar management                                                                                         |
| **Charts**                        | Declarative data visualizations                            | `Chart`, `BarMark`, `LineMark`, `SectorMark`, `.chartXSelection(value:)`                                                                                |
| **TipKit / ActivityKit**          | Contextual feature discovery & Live Activities             | `Tip`, `TipView`, `PopoverTip`, `Activity<Attributes>`, `ActivityConfiguration`                                                                         |
| **Translation / ImagePlayground** | System translation sheets & generative imagery             | `.translationPresentation(isPresented:text:)`, `.imagePlaygroundSheet(isPresented:concepts:onCompletion:)`                                              |
| **Security / CryptoKit**          | Keychain Services, Secure Enclave, modern cryptography     | `SecItemAdd`, `SecItemCopyMatching`, `AES.GCM`, `SHA256`, `Curve25519`, `P256`                                                                          |
| **Combine**                       | Reactive event pipelines                                   | Prefer Swift Concurrency (`AsyncStream`, `AsyncSequence`) unless maintaining existing Combine pipelines                                                 |

---

## 2. Platform Availability Matrix

Always verify exact deployment availability with `get_documentation` before emitting code.

| Modern API                                                                         | iOS     | macOS   | watchOS | tvOS    | visionOS | Replaces                                                      |
| :--------------------------------------------------------------------------------- | :------ | :------ | :------ | :------ | :------- | :------------------------------------------------------------ |
| `Liquid Glass` (`GlassEffectContainer`, `.glassEffect(_:in:)`, `GlassButtonStyle`) | 26.0+   | 26.0+   | 26.0+   | 26.0+   | —        | Custom `.ultraThinMaterial` blur-hack backdrops & glass pills |
| `FoundationModels` (`@Generable`, `LanguageModelSession`)                          | 26.0+   | 26.0+   | 26.0+   | —       | 26.0+    | Ad-hoc prompt JSON string parsing                             |
| `Swift Testing` (`@Test`, `#expect`)                                               | 16.0+\* | 13.0+\* | 9.0+\*  | 16.0+\* | 1.0+\*   | `XCTestCase` / `XCTAssert*` boilerplate (\*Swift 6 toolchain) |
| `SwiftData` (`@Model`, `@Query`, `#Predicate`)                                     | 17.0+   | 14.0+   | 10.0+   | 17.0+   | 1.0+     | Core Data (`.xcdatamodeld`, `NSManagedObject`)                |
| `@Observable` (`Observation`)                                                      | 17.0+   | 14.0+   | 10.0+   | 17.0+   | 1.0+     | `ObservableObject` / `@Published` / `@StateObject`            |
| `TipKit` (`Tip`, `TipView`)                                                        | 17.0+   | 14.0+   | 10.0+   | 17.0+   | 1.0+     | Custom onboarding callout overlays                            |
| `ContentUnavailableView`                                                           | 17.0+   | 14.0+   | 10.0+   | 17.0+   | 1.0+     | Custom empty/error placeholder stacks                         |
| `CLLocationUpdate.liveUpdates()`                                                   | 17.0+   | 14.0+   | 10.0+   | 17.0+   | 1.0+     | `CLLocationManagerDelegate` callback boilerplate              |
| `NavigationStack` / `NavigationSplitView`                                          | 16.0+   | 13.0+   | 9.0+    | 16.0+   | 1.0+     | `NavigationView`                                              |
| `AppIntents` (`AppIntent`, `AppEntity`)                                            | 16.0+   | 13.0+   | 9.0+    | 16.0+   | 1.0+     | Legacy SiriKit `.intentdefinition` codegen                    |
| `Charts` (`Chart`, `LineMark`, `BarMark`)                                          | 16.0+   | 13.0+   | 9.0+    | 16.0+   | 1.0+     | Custom `Path` / Core Graphics chart drawing                   |
| `UIHostingConfiguration`                                                           | 16.0+   | —       | —       | 16.0+   | 1.0+     | Custom `UITableViewCell` / `UICollectionViewCell` subclasses  |
| `.task(priority:_:)` / `FormatStyle`                                               | 15.0+   | 12.0+   | 8.0+    | 15.0+   | 1.0+     | `.onAppear` + GCD / `DateFormatter`                           |

---

## 3. Modern Replacements for Legacy Patterns

### UI & Layout

| Legacy Pattern                                       | Modern Replacement                                                                        | Rationale                                                                      |
| :--------------------------------------------------- | :---------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| `NavigationView`                                     | `NavigationStack` or `NavigationSplitView`                                                | Eliminates split-view desync, column collapse, and nested presentation bugs.   |
| `.onChange(of: x) { newValue in }`                   | `.onChange(of: x) { oldValue, newValue in }` or `{ }`                                     | Single-parameter closure was deprecated in iOS 17.0.                           |
| `.foregroundColor(_:)`                               | `.foregroundStyle(_:)`                                                                    | Supports hierarchical, gradient, and semantic styles across appearances.       |
| `UIAlertView` / `ActionSheet`                        | `.alert(_:isPresented:actions:message:)` or `.confirmationDialog`                         | Declarative presentation bound directly to view state.                         |
| Manual cell sizing (`UITableViewAutomaticDimension`) | `UIHostingConfiguration` inside `UICollectionView`                                        | Embeds SwiftUI views directly inside UIKit cells with automatic sizing.        |
| Custom blur/material backdrop hacks (iOS 26+)        | `.glassEffect(_:in:)`, `GlassEffectContainer`, `.buttonStyle(.glass)` / `.glassProminent` | Native Liquid Glass refraction, morphing transitions, and adaptive legibility. |
| Manual scroll offset observation                     | `.scrollPosition(...)` / `.scrollTargetBehavior(...)`                                     | Native declarative scroll physics, pagination, and offset tracking.            |

### Data, Intelligence, State & Concurrency

| Legacy Pattern                                     | Modern Replacement                                            | Rationale                                                                               |
| :------------------------------------------------- | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------- |
| `ObservableObject` + `@Published`                  | `@Observable` (`Observation`)                                 | Eliminates body re-evaluation when unread properties change; removes property wrappers. |
| Manual JSON regex parsing of model responses       | `FoundationModels` `@Generable` + `LanguageModelSession`      | Schema-constrained token generation with compile-time Swift macro safety.               |
| `DispatchQueue.global().async`                     | `Task { ... }` or structured `async let` / `TaskGroup`        | Cooperative cancellation, priority inheritance, and Swift 6.2 data-race safety.         |
| `DispatchQueue.main.async`                         | `@MainActor` isolation                                        | Compiler-enforced main-thread state mutations.                                          |
| Unintended background hops on `nonisolated async`  | Swift 6.2 `nonisolated(nonsending)` (default) & `@concurrent` | Keeps async helpers on caller's actor by default; opt in to concurrent pool explicitly. |
| Completion handlers (`(Result<T, Error>) -> Void`) | `async throws -> T`                                           | Linear control flow, native `try`/`catch`, impossible to forget invoking a callback.    |
| Core Data `NSFetchRequest` / `NSPredicate`         | SwiftData `@Query` / `#Predicate<T>`                          | Type-checked Swift expressions eliminating runtime string-predicate crashes.            |

---

## 4. MCP Search & Discovery Protocol

### 1. Framework Scoping

Common symbols like `Table`, `Button`, `Tool`, or `View` exist across multiple frameworks. Scope whenever the target framework is known:

```json
{
	"query": "LanguageModelSession",
	"framework": "FoundationModels"
}
```

### 2. Wildcard Syntax (`search_symbols`)

- `Grid*` → `Grid`, `GridRow`, `GridItem`
- `*Style` → `ButtonStyle`, `ToggleStyle`, `LabelStyle`
- `Navigation*View` → `NavigationSplitView`, `NavigationView`
- `Grid?tem` → `GridItem`

### 3. Symbol Type Filtering

- `func` / `function` → DocC `method`, `typemethod`, `instancemethod`, `operator`
- `var` / `property` → DocC `property`, `typeproperty`, `instanceproperty`
- `struct`, `class`, `protocol`, `enum`, `typealias`, or `type` (all nominal types)

### 4. Token-Efficient Declaration Verification (`get_documentation`)

Pass `concise: true` when verifying multiple APIs in one turn:

```json
{
	"path": "interactiveDismissDisabled",
	"framework": "SwiftUI",
	"concise": true
}
```

---

## 5. Runtime Surfaces & CLI Utilities

### Hermes Agent Plugin (`subdir: hermes`)

- **Slash / CLI commands**: `/apple-docs demo`, `/apple-docs idiom <query>`, `/apple-docs search <query>`, `/apple-docs diagnose <log>`, `/apple-docs vectors` (or `hermes apple-docs vectors` from shell).
- **Context references**: `@apple:NavigationSplitView` or `@apple:SwiftUI/GlassEffectContainer` injects grounded DocC into any prompt.
- **Compiler hook**: `transform_terminal_output` automatically annotates failed `swift build`, `swiftc`, and `xcodebuild` output with verified Swift 6 replacements.
- **768-d dense vectors**: Hydrated into `plugin-data/apple-docs.db` via `/apple-docs vectors` or Hermes Desktop **Settings → Apple Docs → Download 768-d Vectors**; live query embedding activates automatically when `GEMINI_API_KEY` or `GOOGLE_API_KEY` is configured in Hermes profile secrets.

### Standalone MCP / Antigravity Plugin

- **Antigravity plugin validation**: `agy plugin install .` / `agy plugin validate .`
- **One-click MCP config**: `apple-doc-plugin install --target cursor|claude-desktop|windsurf|antigravity|vscode`
- **Diagnostics & local vectors**: `apple-doc-plugin setup`, `apple-doc-plugin doctor`, `npm run embed-index:batch -- --all`, `apple-doc-plugin download-model`, `apple-doc-plugin download-vectors`
