#!/usr/bin/env node
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const pluginRoot = path.resolve(__dirname, '..');
const nodeModules = path.join(pluginRoot, 'node_modules');
const distIndex = path.join(pluginRoot, 'dist', 'index.js');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPM_TIMEOUT_MS = 120_000;
const LOCK_WAIT_TIMEOUT_MS = 60_000;
const LOCK_POLL_INTERVAL_MS = 200;
const STALE_LOCK_MS = 5 * 60 * 1000;
const PLACEHOLDER_RE = /\$\{(extensionPath|PLUGIN_ROOT|PLUGIN_DATA)\}/g;
const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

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

function isDirWritable(targetDir) {
	try {
		let probe = path.resolve(targetDir);
		while (!fs.existsSync(probe)) {
			const parent = path.dirname(probe);
			if (parent === probe) {
				return false;
			}
			probe = parent;
		}
		if (!fs.statSync(probe).isDirectory()) {
			return false;
		}
		fs.accessSync(probe, fs.constants.W_OK);
		return true;
	} catch {
		return false;
	}
}

function resolveBootstrapStateDir({
	root = pluginRoot,
	env = process.env,
	writableCheck = isDirWritable,
} = {}) {
	if (writableCheck(root)) {
		return root;
	}
	const pluginData =
		typeof env.PLUGIN_DATA === 'string' ? env.PLUGIN_DATA.trim() : '';
	if (pluginData && path.isAbsolute(pluginData) && writableCheck(pluginData)) {
		return pluginData;
	}
	const uid =
		typeof process.getuid === 'function'
			? String(process.getuid())
			: String(os.userInfo().username || 'user').replace(
					/[^a-zA-Z0-9_-]/g,
					'_',
				);
	const shortHash = crypto
		.createHash('sha256')
		.update(path.resolve(root))
		.digest('hex')
		.slice(0, 12);
	return path.join(os.tmpdir(), `apple-doc-plugin-${uid}-${shortHash}`);
}

function expandLauncherDbPath(
	rawPath,
	{ root = pluginRoot, env = process.env } = {},
) {
	if (typeof rawPath !== 'string' || rawPath.length === 0) {
		return rawPath;
	}
	const resolvedRoot =
		(typeof env.PLUGIN_ROOT === 'string' && env.PLUGIN_ROOT.trim()) || root;
	const rawPluginData =
		typeof env.PLUGIN_DATA === 'string' ? env.PLUGIN_DATA.trim() : '';
	const pluginData =
		rawPluginData && path.isAbsolute(rawPluginData) ? rawPluginData : '';
	return rawPath.replace(PLACEHOLDER_RE, (match, name) => {
		if (name === 'extensionPath') return root;
		if (name === 'PLUGIN_ROOT') return resolvedRoot;
		if (name === 'PLUGIN_DATA') return pluginData || match;
		return match;
	});
}

function sleepSync(ms) {
	Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

function hasCoreDependency() {
	try {
		require.resolve('better-sqlite3', { paths: [pluginRoot] });
		return true;
	} catch {
		return false;
	}
}

function needsBootstrap(stateDir) {
	if (!fs.existsSync(nodeModules) || !fs.existsSync(distIndex)) {
		return true;
	}
	if (stateDir) {
		const markerPath = path.join(stateDir, '.bootstrap-complete');
		if (fs.existsSync(markerPath)) {
			return false;
		}
	}
	return !hasCoreDependency();
}

function ensureSafeStateDir(stateDir) {
	try {
		const existing = fs.lstatSync(stateDir);
		if (existing.isSymbolicLink() || !existing.isDirectory()) {
			throw new Error(
				`Refusing to use unsafe bootstrap state directory: ${stateDir}`,
			);
		}
		return;
	} catch (err) {
		if (err.code !== 'ENOENT') {
			throw err;
		}
	}
	fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
	const created = fs.lstatSync(stateDir);
	if (created.isSymbolicLink() || !created.isDirectory()) {
		throw new Error(
			`Refusing to use unsafe bootstrap state directory: ${stateDir}`,
		);
	}
}

function acquireBootstrapLock(lockPath) {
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

function releaseBootstrapLock(lockPath) {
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

function writeMarkerAtomic(markerPath) {
	const tmpPath = `${markerPath}.${process.pid}.${Date.now()}.tmp`;
	try {
		fs.writeFileSync(
			tmpPath,
			`${JSON.stringify({ ts: Date.now(), node: process.version })}\n`,
			{ mode: 0o600 },
		);
		fs.renameSync(tmpPath, markerPath);
	} catch (err) {
		try {
			fs.unlinkSync(tmpPath);
		} catch {}
		throw err;
	}
}

function ensureBootstrapped() {
	const stateDir = resolveBootstrapStateDir();
	const lockPath = path.join(stateDir, '.bootstrap.lock');
	const markerPath = path.join(stateDir, '.bootstrap-complete');

	if (!needsBootstrap(stateDir) && !fs.existsSync(lockPath)) {
		return stateDir;
	}

	ensureSafeStateDir(stateDir);
	acquireBootstrapLock(lockPath);
	try {
		if (!needsBootstrap(stateDir)) {
			return stateDir;
		}

		// npm registry tarballs do not ship package-lock.json, so `npm ci`
		// (lockfile-only) would hard-fail there. Use it when the lockfile exists
		// (git clones — the reproducible path), and fall back to `npm install`
		// for tarball installs.
		const useCi = fs.existsSync(path.join(pluginRoot, 'package-lock.json'));

		// Auto-bootstrap dependencies if missing or incomplete (e.g. fresh clone or
		// remote plugin install). Development dependencies are required here:
		// `npm run build:ts` runs `tsc`, and `--omit=dev` leaves TypeScript and
		// @types/node out.
		if (!fs.existsSync(nodeModules) || !hasCoreDependency()) {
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
				try {
					fs.rmSync(nodeModules, { recursive: true, force: true });
				} catch {}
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

		writeMarkerAtomic(markerPath);
	} finally {
		releaseBootstrapLock(lockPath);
	}

	return stateDir;
}

function main() {
	let stateDir;
	try {
		stateDir = ensureBootstrapped();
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
			const lockPath = path.join(stateDir, '.bootstrap.lock');
			try {
				ensureSafeStateDir(stateDir);
				acquireBootstrapLock(lockPath);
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
				} finally {
					releaseBootstrapLock(lockPath);
				}
			} catch (rebuildErr) {
				process.stderr.write(
					'[apple-doc-plugin] Warning: Native sqlite rebuild deferred. Server will continue in dynamic DocC CDN fallback mode.\n',
				);
			}
		}
	}

	// Sanitize environment variables if literal template strings were passed
	if (process.env.APPLE_DOCS_DB_PATH) {
		process.env.APPLE_DOCS_DB_PATH = expandLauncherDbPath(
			process.env.APPLE_DOCS_DB_PATH,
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
		expandLauncherDbPath,
		isDirWritable,
		resolveBootstrapStateDir,
	};
}
