#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const pluginRoot = path.resolve(__dirname, '..');
const nodeModules = path.join(pluginRoot, 'node_modules');
const distIndex = path.join(pluginRoot, 'dist', 'index.js');
const lockPath = path.join(pluginRoot, '.bootstrap.lock');
const markerPath = path.join(pluginRoot, '.bootstrap-complete');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPM_TIMEOUT_MS = 120_000;
const LOCK_WAIT_TIMEOUT_MS = 60_000;
const LOCK_POLL_INTERVAL_MS = 200;
const STALE_LOCK_MS = 5 * 60 * 1000;

// npm child processes (install/build/rebuild) execute third-party lifecycle
// scripts (e.g. native postinstall downloaders). Pass only a minimal explicit
// allowlist so ambient credentials (OPENAI_API_KEY, GITHUB_TOKEN, AWS_*,
// GEMINI_API_KEY, etc.) and NODE_OPTIONS are never exposed to npm.
const ALLOWED_CHILD_ENV_KEYS = [
	'PATH',
	'HOME',
	'USER',
	'LOGNAME',
	'TMPDIR',
	'TEMP',
	'TMP',
	'LANG',
	'LC_ALL',
	'XDG_CACHE_HOME',
	'NODE_EXTRA_CA_CERTS',
	'SystemRoot',
	'COMSPEC',
	'APPDATA',
	'LOCALAPPDATA',
	'npm_config_cache',
];

function buildChildEnv(sourceEnv = process.env) {
	const env = {};
	for (const key of ALLOWED_CHILD_ENV_KEYS) {
		const val = sourceEnv[key];
		if (typeof val === 'string' && val.length > 0) {
			env[key] = val;
		}
	}
	return env;
}

function sleepSync(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function needsBootstrap() {
	return !fs.existsSync(nodeModules) || !fs.existsSync(distIndex);
}

function acquireBootstrapLock() {
	const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
	while (true) {
		try {
			const fd = fs.openSync(lockPath, 'wx');
			try {
				fs.writeFileSync(
					fd,
					`${JSON.stringify({ pid: process.pid, ts: Date.now() })}\n`,
				);
			} finally {
				fs.closeSync(fd);
			}
			return;
		} catch (err) {
			if (err.code !== 'EEXIST') {
				throw err;
			}
			try {
				const stat = fs.statSync(lockPath);
				if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
					fs.unlinkSync(lockPath);
					continue;
				}
			} catch (statErr) {
				if (statErr.code === 'ENOENT') {
					continue;
				}
			}
			if (Date.now() >= deadline) {
				throw new Error(
					`Timed out waiting for bootstrap lock (${lockPath}) after ${LOCK_WAIT_TIMEOUT_MS / 1000}s`,
				);
			}
			sleepSync(LOCK_POLL_INTERVAL_MS);
		}
	}
}

function releaseBootstrapLock() {
	try {
		fs.unlinkSync(lockPath);
	} catch (err) {
		if (err.code !== 'ENOENT') {
			process.stderr.write(
				`[apple-doc-plugin] Warning: failed to remove bootstrap lock: ${err.message}\n`,
			);
		}
	}
}

function ensureBootstrapped() {
	if (!needsBootstrap() && !fs.existsSync(lockPath)) {
		return;
	}

	acquireBootstrapLock();
	try {
		if (!needsBootstrap()) {
			return;
		}

		// npm registry tarballs do not ship package-lock.json, so `npm ci`
		// (lockfile-only) would hard-fail there. Use it when the lockfile exists
		// (git clones — the reproducible path), and fall back to `npm install`
		// for tarball installs.
		const useCi = fs.existsSync(path.join(pluginRoot, 'package-lock.json'));

		// Auto-bootstrap dependencies if missing (e.g. fresh clone or remote plugin install).
		// Development dependencies are required here: `npm run build:ts` runs `tsc`, and
		// `--omit=dev` leaves TypeScript and @types/node out.
		if (!fs.existsSync(nodeModules)) {
			const installArgs = [useCi ? 'ci' : 'install', '--no-audit', '--no-fund'];
			process.stderr.write(
				`[apple-doc-plugin] Installing dependencies (${npmCmd} ${installArgs[0]})...\n`,
			);
			try {
				execFileSync(npmCmd, installArgs, {
					cwd: pluginRoot,
					stdio: ['ignore', 'ignore', 'inherit'],
					env: buildChildEnv(),
					timeout: NPM_TIMEOUT_MS,
				});
			} catch (err) {
				throw new Error(`Failed to auto-install dependencies: ${err.message}`);
			}
		}

		// Auto-build TS only (never rewrite desktop/plugin.js at MCP launch).
		if (!fs.existsSync(distIndex)) {
			process.stderr.write('[apple-doc-plugin] Building project...\n');
			try {
				execFileSync(npmCmd, ['run', 'build:ts'], {
					cwd: pluginRoot,
					stdio: ['ignore', 'ignore', 'inherit'],
					env: buildChildEnv(),
					timeout: NPM_TIMEOUT_MS,
				});
			} catch (err) {
				throw new Error(`Failed to build dist/index.js: ${err.message}`);
			}
		}

		if (!fs.existsSync(distIndex)) {
			throw new Error(`Bootstrap completed without producing ${distIndex}`);
		}

		fs.writeFileSync(
			markerPath,
			`${JSON.stringify({ ts: Date.now(), node: process.version })}\n`,
		);
	} finally {
		releaseBootstrapLock();
	}
}

function main() {
	try {
		ensureBootstrapped();
	} catch (err) {
		process.stderr.write(`[apple-doc-plugin] Fatal: ${err.message}\n`);
		process.exit(1);
	}

	// Verify better-sqlite3 native bindings integrity
	try {
		require('better-sqlite3');
	} catch (nativeErr) {
		const msg = nativeErr?.message || '';
		if (
			msg.includes('bindings') ||
			msg.includes('NODE_MODULE_VERSION') ||
			msg.includes('invalid ELF header') ||
			msg.includes('mach-o file')
		) {
			try {
				process.stderr.write(
					'[apple-doc-plugin] Native better-sqlite3 binding mismatch; rebuilding...\n',
				);
				execFileSync(npmCmd, ['rebuild', 'better-sqlite3'], {
					cwd: pluginRoot,
					stdio: ['ignore', 'ignore', 'inherit'],
					env: buildChildEnv(),
					timeout: NPM_TIMEOUT_MS,
				});
			} catch (rebuildErr) {
				process.stderr.write(
					'[apple-doc-plugin] Warning: Native sqlite rebuild deferred. Server will continue in dynamic DocC CDN fallback mode.\n',
				);
			}
		}
	}

	// Sanitize environment variables if literal template strings were passed
	if (
		process.env.APPLE_DOCS_DB_PATH &&
		process.env.APPLE_DOCS_DB_PATH.includes('${extensionPath}')
	) {
		process.env.APPLE_DOCS_DB_PATH = process.env.APPLE_DOCS_DB_PATH.replace(
			/\$\{extensionPath\}/g,
			pluginRoot,
		);
	}

	// Launch the MCP server
	import(pathToFileURL(distIndex).href).catch((err) => {
		process.stderr.write(
			`[apple-doc-plugin] Failed to start MCP server: ${err.stack || err}\n`,
		);
		process.exit(1);
	});
}

if (require.main === module) {
	main();
} else {
	module.exports = {
		ALLOWED_CHILD_ENV_KEYS,
		buildChildEnv,
	};
}
