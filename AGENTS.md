# apple-doc-plugin

Offline-first Apple Developer Documentation suite shipping as a Node.js MCP server, a Hermes Agent Python plugin, a Hermes Desktop UI plugin, and a portable Antigravity/agent plugin from one repository.

## Dev Environment

- Node.js `>=22` (ESM, `npm`), TypeScript `tsc`, Prettier, and Python 3 + `pytest` for Hermes plugin tests.
- Local Hermes CLI (`hermes`) validates plugin manifests and SDK compliance.
- Optional env vars (see `.env.example`): `GEMINI_API_KEY`, `APPLE_DOCS_DB_PATH`, `APPLE_DOCS_EMBEDDING_PROVIDER`, `APPLE_DOCS_EMBEDDING_MODEL_PATH`, `APPLE_DOCS_EMBEDDING_DIMENSIONS`, `APPLE_DOCS_SKIP_AUTO_IMPORT`. Never commit `.env` or secret values.

## Commands

- Lint + typecheck: `npm run check` (`tsc --noEmit && prettier --check .`)
- Build TS + Desktop bundle: `npm run build` (runs `tsc` and `npm run build:desktop`)
- Rebuild Desktop bundle only: `npm run build:desktop` (bundles `desktop/src/` -> `desktop/plugin.js` and formats it)
- Full JS tests: `npm test` (runs `build`, `node --test test/**/*.test.js`, then `git diff --exit-code desktop/plugin.js`)
- Single JS test: `node --test test/unit/<file>.test.js` (run `npm run build` first if `src/` or `desktop/src/` changed)
- Python / Hermes tests: `npm run test:python` (runs `pytest --rootdir=test/python --import-mode=importlib test/python/` using Hermes' venv when installed)
- Everything: `npm run test:all`
- Hermes SDK manifest & validation: `hermes plugins manifest .` (regenerate), `hermes plugins manifest . --check`, and `hermes plugins validate . --require-sdk`
- Antigravity plugin validation: `npm run plugin:validate` (`agy plugin validate .`)

## Architecture & Boundaries

| Surface               | Entrypoint / Path                                                                 | Notes                                                                                                                                                                                   |
| :-------------------- | :-------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP Server & CLI (TS) | `src/index.ts`, `src/cli/router.ts`, `src/server/app.ts`                          | Strict unidirectional layers: `src/cli/` -> `src/server/` -> `src/server/services/` -> `src/server/db/database.ts` & `src/apple-client/index.ts`.                                       |
| MCP Launcher          | `bin/launcher.cjs`                                                                | Auto-bootstraps `node_modules`/`dist/` when missing; scrubs credential env vars before running `npm`.                                                                                   |
| Offline Corpus        | `data/apple-docs.db`                                                              | Shipped read-only SQLite FTS5 corpus (95,899 symbols, zero dense vectors by default; vectors hydrate into `data/apple-docs.runtime.db`).                                                |
| Hermes Python Plugin  | `__init__.py`, `plugin.yaml`, `bridges/hermes/`                                   | Modular `hermes_sdk.Plugin` (`tools.py`, `hooks.py`, `commands.py`, `context_refs.py`) backed by `native_engine.py` (read-only FTS5 + idiom RRF) and profile-scoped `hermes_bridge.py`. |
| Hermes Dashboard API  | `dashboard/manifest.json`, `dashboard/plugin_api.py`                              | FastAPI router mounted at `/api/plugins/apple-doc-plugin/`, backed by `bridges/hermes/native_engine.py`.                                                                                |
| Hermes Desktop Plugin | `desktop/src/index.js` -> `desktop/plugin.js`                                     | Single uncompiled ESM bundle built by `scripts/bundle-desktop.js` (zero bundler deps). May only import `@hermes/plugin-sdk`, `react`, `react/jsx-runtime`.                              |
| Agent Plugin Assets   | `plugin.json`, `mcp_config.json`, `skills/apple-docs/SKILL.md`, `rules/AGENTS.md` | `rules/AGENTS.md` is the **bundled user rule** for Apple dev projects, not this repo's contributor guide.                                                                               |

## Conventions & Pitfalls

- **Edit `desktop/src/`, never hand-edit `desktop/plugin.js`**: `scripts/bundle-desktop.js` concatenates `desktop/src/` in explicit `MODULE_ORDER` and strips ES imports/exports; `npm test` fails via `check:desktop` if `desktop/plugin.js` is out of sync with `git diff`.
- **No JSX in `desktop/src/`**: Hermes Desktop loads `desktop/plugin.js` uncompiled; use `jsx()`/`jsxs()` from `react/jsx-runtime` only.
- **Add new desktop modules to `MODULE_ORDER`**: Any new file under `desktop/src/` must be registered in `scripts/bundle-desktop.js` (and any new `@hermes/plugin-sdk` or `react` import added to its `HEADER`).
- **Keep `src/server/services/` headless**: No `process.exit()`, `argv` parsing, or direct stdout/stderr formatting in services; keep CLI formatting in `src/cli/`.
- **Hermes SDK compliance**: Export `plugin = hermes_sdk.Plugin()` via `Plugin.include(...)`, use relative imports for package modules and only public `hermes_sdk.*` imports (zero `agent.*`), keep `plugin.yaml` synced with `hermes plugins manifest .`, and never persist API keys in Desktop `ctx.storage` (Catalog Rule 11).
- **Pytest root isolation**: Because the repo root contains `__init__.py` inside a hyphenated folder (`apple-doc-plugin`), always pass `--rootdir=test/python --import-mode=importlib` (handled automatically by `npm run test:python`).
- **Credential & DB hygiene**: Resolve `GEMINI_API_KEY` solely through `services.secrets.get`, never pass ambient Google ADC under Hermes (`APPLE_DOCS_DISABLE_ADC=1`), and read `data/apple-docs.db` in read-only mode (`?mode=ro`) during normal operation.
