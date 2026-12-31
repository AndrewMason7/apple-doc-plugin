---
trigger: glob
globs: '**/*.swift, **/Package.swift, **/*.m, **/*.mm, **/*.h, **/*.xcconfig'
description: Modern Swift 6.2 and iOS 27.4 framework, concurrency, and API replacement guardrails
---

# Modern Swift 6.2 & iOS 27.4 Coding Guardrails

When authoring or refactoring Swift and Objective-C files in this workspace:

- **Swift 6.2 Structured Concurrency**: Use `async`/`await`, `Task`, `AsyncStream`, `@MainActor` isolation, and typed throws where appropriate. Do not introduce new completion-handler closures or manual `DispatchQueue` synchronization unless bridging a legacy C/Objective-C callback via `withCheckedThrowingContinuation`.
- **On-Device Intelligence (`FoundationModels`)**: For on-device LLM generation, structured extraction, and tool calling, verify `FoundationModels` symbols (`SystemLanguageModel`, `LanguageModelSession`, `@Generable`, `@Guide`, `Tool`) via `get_documentation` with `framework: "FoundationModels"`—never invent custom prompt-parsing JSON wrappers when `@Generable` fits.
- **System Integration (`AppIntents`)**: Expose app actions, Spotlight/Siri entities, and Control Center / Shortcuts integrations through `AppIntents` (`AppIntent`, `AppEntity`, `AppShortcutsProvider`, `@Parameter`).
- **Observation & State (`@Observable`)**: On iOS 17+ / macOS 14+, prefer `@Observable` and `@Bindable` (`import Observation`) over Combine's `ObservableObject`, `@Published`, and `@StateObject`.
- **Persistence (`SwiftData`)**: Prefer `@Model`, `@Query`, `ModelContainer`, `ModelContext`, and `#Predicate<T>` over new `.xcdatamodeld` / `NSManagedObject` boilerplate unless maintaining an existing Core Data stack.
- **Declarative Navigation**: Always use `NavigationStack` or `NavigationSplitView` with `.navigationDestination(for:)`—never deprecated `NavigationView` or single-parameter `.onChange(of:) { newValue in }`.
- **Modern Unit Testing (`Testing`)**: Prefer Swift `Testing` (`import Testing`, `@Suite`, `@Test`, `#expect`, `#require`) over new `XCTestCase` subclasses unless UI testing (`XCUIApplication`) or performance metrics (`measure`) require `XCTest`.
