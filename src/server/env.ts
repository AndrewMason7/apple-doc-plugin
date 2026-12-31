import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { parseEnv } from 'node:util';
import { logger as rootLogger } from './logger.js';

export interface EnvLoadResult {
	loaded: boolean;
	error?: string;
}

export interface LoadEnvironmentOptions {
	/** Optional allowlist predicate restricting which keys may be loaded. */
	allowKey?: (key: string) => boolean;
	/** Target environment map to populate; defaults to process.env. */
	targetEnv?: NodeJS.ProcessEnv;
}

export interface LoadStartupEnvironmentOptions {
	logger?: (message: string) => void;
	targetEnv?: NodeJS.ProcessEnv;
}

const log = rootLogger.child({ module: 'env' });

/**
 * Keys that MUST NEVER be injected from a `.env` file into the Node process
 * because they can alter TLS verification, proxy routing, loader/linker paths,
 * cloud credential discovery, or Node runtime flags.
 */
export const DENIED_ENV_KEYS = new Set<string>([
	'NODE_OPTIONS',
	'NODE_TLS_REJECT_UNAUTHORIZED',
	'NODE_EXTRA_CA_CERTS',
	'NODE_PATH',
	'HTTP_PROXY',
	'HTTPS_PROXY',
	'ALL_PROXY',
	'NO_PROXY',
	'GOOGLE_APPLICATION_CREDENTIALS',
	'LD_PRELOAD',
	'LD_LIBRARY_PATH',
	'PATH',
	'HOME',
	'USER',
	'SHELL',
	'TMPDIR',
	'TEMP',
	'TMP',
	'PLUGIN_ROOT',
	'PLUGIN_DATA',
	'COMSPEC',
	'SYSTEMROOT',
]);

const DENIED_ENV_PREFIXES = ['DYLD_', 'LD_'];

const STARTUP_EXACT_ALLOWLIST = new Set<string>([
	'GEMINI_API_KEY',
	'GOOGLE_API_KEY',
	'LOG_LEVEL',
	'LOG_FORMAT',
	'XDG_CACHE_HOME',
]);

const APPLE_DOCS_KEY_RE = /^APPLE_DOCS_[A-Z0-9_]+$/;

export function isDeniedEnvKey(key: string): boolean {
	const upper = key.toUpperCase();
	if (DENIED_ENV_KEYS.has(upper)) {
		return true;
	}
	return DENIED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

export function isAllowedStartupEnvKey(key: string): boolean {
	if (isDeniedEnvKey(key)) {
		return false;
	}
	return STARTUP_EXACT_ALLOWLIST.has(key) || APPLE_DOCS_KEY_RE.test(key);
}

export function loadEnvironment(
	explicitPath?: string,
	logger: (message: string) => void = (msg: string) => log.info(msg),
	options: LoadEnvironmentOptions = {},
): EnvLoadResult {
	const targetPath = explicitPath ?? '.env';
	const targetEnv = options.targetEnv ?? process.env;

	try {
		const stat = lstatSync(targetPath);
		if (stat.isSymbolicLink() || !stat.isFile()) {
			const message = `Refusing to load non-regular or symlink .env file: ${targetPath}`;
			logger(
				`Failed to load .env: ${message}; continuing in offline SQLite mode`,
			);
			return { loaded: false, error: message };
		}

		const parsed = parseEnv(readFileSync(targetPath, 'utf8'));
		for (const [key, value] of Object.entries(parsed)) {
			if (typeof value !== 'string') continue;
			if (isDeniedEnvKey(key)) continue;
			if (options.allowKey && !options.allowKey(key)) continue;
			if (targetEnv[key] !== undefined) continue;
			targetEnv[key] = value;
		}
		return { loaded: true };
	} catch (err: unknown) {
		if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
			logger('No .env found; running offline SQLite mode');
			return { loaded: false };
		}
		const message = err instanceof Error ? err.message : String(err);
		logger(
			`Failed to load .env: ${message}; continuing in offline SQLite mode`,
		);
		return { loaded: false, error: message };
	}
}

const pathEntryExists = (filePath: string): boolean => {
	try {
		lstatSync(filePath);
		return true;
	} catch {
		return false;
	}
};

/**
 * Loads startup `.env` files with strict key allowlisting and deterministic
 * precedence:
 *   1. Host `process.env` (highest — never overwritten)
 *   2. `${PLUGIN_DATA}/.env` (when `PLUGIN_DATA` is an absolute path)
 *   3. `<projectRoot>/.env` (lowest)
 */
export function loadStartupEnvironment(
	projectRoot: string,
	options: LoadStartupEnvironmentOptions = {},
): void {
	const targetEnv = options.targetEnv ?? process.env;
	const loggerFn = options.logger ?? ((msg: string) => log.debug(msg));
	const loadOpts: LoadEnvironmentOptions = {
		allowKey: isAllowedStartupEnvKey,
		targetEnv,
	};

	const pluginData = targetEnv.PLUGIN_DATA?.trim();
	if (pluginData && isAbsolute(pluginData)) {
		const pluginEnvPath = join(pluginData, '.env');
		if (pathEntryExists(pluginEnvPath)) {
			loadEnvironment(pluginEnvPath, loggerFn, loadOpts);
		}
	}

	const projectEnvPath = join(projectRoot, '.env');
	if (pathEntryExists(projectEnvPath)) {
		loadEnvironment(projectEnvPath, loggerFn, loadOpts);
	}
}
