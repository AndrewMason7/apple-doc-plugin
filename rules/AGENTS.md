# Apple Developer Documentation Grounding Rules

When working on Apple platforms (iOS, macOS, watchOS, tvOS, visionOS, Swift, Objective-C):

- **Discover with `semantic_search` First**: Query the offline **118,255-symbol iOS 27.4 corpus across 49 frameworks** (23,602 DocC abstracts) via `semantic_search` for exact APIs, behavioral intents (`"prevent sheet swipe dismiss"`), and React/Web/CSS/Android-to-SwiftUI Idiom RRF (`"useEffect"`, `"SharedPreferences"`). Always inspect the **Search Mode** banner (`Hybrid` 768-d vectors vs `Lexical-only` fallback) before relying on paraphrase rankings.
- **Verify Declarations with `get_documentation`**: Never guess Swift argument labels, closure signatures, availability, or deprecations. Pass bare symbol titles (`path: "NavigationStack"`, optional `framework`, `concise: true` for compact checks) or run the `Doc Call` emitted by search results.
- **Wildcard Globbing via `search_symbols`**: Load `search_symbols` on demand only when you need raw prefix/infix/suffix globbing (`Grid*`, `*Style`, `Navigation*View`, `Grid?tem`).
- **Inspect Health & Delegate Broad Sweeps**: Check `index_info` or `apple-docs://status` for live counts and vector status, and delegate multi-framework audits or large symbol sweeps to the bundled `apple-api-architect` subagent.
