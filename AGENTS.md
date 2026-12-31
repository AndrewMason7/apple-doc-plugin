# apple-doc-plugin

Offline-first Apple Developer Documentation suite shipping a self-contained Hermes Agent plugin (`hermes/`, pinnable via catalog `subdir: hermes`), a Node.js MCP server (`src/`), and a portable Antigravity/agent plugin from one repository.

## Dev Environment

- Node.js `>=22` (ESM, `npm`), TypeScript `tsc`, Prettier, and Python 3 + `pytest` for Hermes plugin tests.
- Local Hermes CLI (`hermes`) validates plugin manifests and SDK compliance against `./hermes`.
- Optional standalone MCP env vars (see `.env.example`): `GEMINI_API_KEY`, `APPLE_DOCS_DB_PATH`, `APPLE_DOCS_EMBEDDING_PROVIDER`, `APPLE_DOCS_EMBEDDING_MODEL_PATH`, `APPLE_DOCS_EMBEDDING_DIMENSIONS`, `APPLE_DOCS_SKIP_AUTO_IMPORT`. Never commit `.env` or secret values.

## Commands

- Lint + typecheck: `npm run check` (`tsc --noEmit && prettier --check .`)
- Build TS + Desktop bundle: `npm run build` (runs `build:ts` and `build:desktop`)
- Rebuild Desktop bundle only: `npm run build:desktop` (bundles `desktop/src/` -> `hermes/desktop/plugin.js` and formats it)
- Full JS tests: `npm test` (runs `build`, `node --test test/**/*.test.js`, then `git diff --exit-code hermes/desktop/plugin.js`)
- Single JS test: `node --test test/unit/<file>.test.js` (run `npm run build` first if `src/` or `desktop/src/` changed)
- Python / Hermes tests: `npm run test:python` (runs `pytest --rootdir=test/python --import-mode=importlib test/python/` using Hermes' venv when installed)
- Everything: `npm run test:all`
- Local Gemini Batch API embeddings: `npm run embed-index:batch -- --all` (50% off `gemini-embedding-2` Batch API with resumable shards in `.cache/gemini-batch/`; pass `--resume` to continue interrupted runs; keep `.db`/`.db.gz` vector bundles strictly local/gitignored)
- Hermes SDK manifest & validation: `hermes plugins manifest ./hermes` (regenerate), `hermes plugins manifest ./hermes --check`, and `hermes plugins validate ./hermes --install-deps --require-sdk`
- Antigravity plugin validation: `npm run plugin:validate` (`agy plugin validate .`) and `npm run plugin:validate:strict` (enforces `mcpServers: 1`, `agents: 1`, `rules: 2`, `skills: 1` with zero unexpected warnings)

## Architecture & Boundaries

| Surface               | Entrypoint / Path                                                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                      |
| :-------------------- | :--------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes Plugin Subdir  | `hermes/` (`plugin.yaml`, `__init__.py`, `tools.py`, `hooks.py`, `commands.py`, `context_refs.py`, `native_engine.py`) | Self-contained pure-Python `hermes_sdk.Plugin` pinned via catalog `subdir: hermes` (zero Node dependency, zero subprocesses, zero credentials).                                                                                                                                                                                                            |
| Hermes Dashboard API  | `hermes/dashboard/manifest.json`, `hermes/dashboard/plugin_api.py`, `hermes/dashboard/dist/index.js`                   | Profile-scoped `dashboard_backend` (mutually exclusive with top-level `router`) mounted at `/api/plugins/apple-doc-plugin/` + web tab, backed by `hermes/native_engine.py`.                                                                                                                                                                                |
| Hermes Desktop Plugin | `desktop/src/index.js` -> `hermes/desktop/plugin.js`                                                                   | Single uncompiled ESM bundle built by `scripts/bundle-desktop.js` (zero bundler deps). May only import `@hermes/plugin-sdk`, `react`, `react/jsx-runtime`.                                                                                                                                                                                                 |
| Offline Corpus        | `hermes/data/corpus.manifest.json` + `hermes/data/symbols-*.jsonl.gz`                                                  | Zero-binary ~2.72 MiB plain-text UTF-8 gzipped JSONL shards (118,255 iOS 27.4 symbols / 49 frameworks, 23,602 abstracts, each shard `< 700 KiB`). Lazily materialized atomically into Hermes `services.data_dir/apple-docs.db`, Antigravity `${PLUGIN_DATA}/apple-docs.runtime.db`, or Node MCP `data/apple-docs.runtime.db` (`src/server/db/db-path.ts`). |
| MCP Server & CLI (TS) | `src/index.ts`, `src/cli/router.ts`, `src/server/app.ts`, `bin/launcher.cjs`                                           | Strict unidirectional layers: `src/cli/` -> `src/server/` -> `src/server/services/` -> `src/server/db/database.ts` & `src/apple-client/index.ts`. Excluded from `hermes/`.                                                                                                                                                                                 |
| Agent Plugin Assets   | `plugin.json`, `mcp_config.json`, `agents/apple-api-architect.md`, `skills/apple-docs/SKILL.md`, `rules/*.md`          | Native Antigravity v1 plugin surface excluded from `hermes/`. `rules/AGENTS.md` (always-on) and `rules/swift-modernization.md` (glob-scoped) are **bundled user rules** for Apple dev projects, not this repo's contributor guide.                                                                                                                         |

## Conventions & Pitfalls

- **Keep `hermes/` 100% self-contained**: Never add symlinks or `../` path escapes inside `hermes/`; keep `hermes/skills/apple-docs/SKILL.md` and `hermes/skills/apple-docs/references/*.md` byte-identical to `skills/apple-docs/` (verified by `test_hermes_manifest.py` and `antigravity-plugin.test.js`).
- **Edit `desktop/src/`, never hand-edit `hermes/desktop/plugin.js`**: `scripts/bundle-desktop.js` concatenates `desktop/src/` in explicit `MODULE_ORDER` and verifies static invariants; `npm test` fails via `check:desktop` if `hermes/desktop/plugin.js` is out of sync with `git diff`.
- **No JSX in `desktop/src/`**: Hermes Desktop loads `hermes/desktop/plugin.js` uncompiled; use `jsx()`/`jsxs()` from `react/jsx-runtime` only.
- **Add new desktop modules to `MODULE_ORDER`**: Any new file under `desktop/src/` must be registered in `scripts/bundle-desktop.js` (and any new `@hermes/plugin-sdk` or `react` import added to its `HEADER`).
- **Keep `src/server/services/` headless**: No `process.exit()`, `argv` parsing, or direct stdout/stderr formatting in services; keep CLI formatting in `src/cli/`.
- **Hermes SDK & security compliance**: Export `plugin = hermes_sdk.Plugin()` via `Plugin.include(...)`, use relative imports and only public `hermes_sdk.*` imports (zero `agent.*`, zero ambient `os.environ`), route live DocC fetches through `services.http.request`, enforce `services.policy.check_read`/`check_fetch` + `os.path.realpath()` DB confinement, scrub outputs via `services.redaction`, sync `hermes/plugin.yaml` with `hermes plugins manifest ./hermes`, and never persist API keys in Desktop `ctx.storage` (Catalog Rule 11).
