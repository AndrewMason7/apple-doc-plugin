import { createHash } from 'node:crypto';
import {
	accessSync,
	closeSync,
	constants,
	copyFileSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	realpathSync,
	renameSync,
	statSync,
	unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import Database from 'better-sqlite3';

/**
 * Shared database path resolver for the MCP server, CLI commands, and scripts.
 *
 * `hermes/data/corpus.manifest.json` + `symbols-*.jsonl.gz` are the immutable
 * git-tracked plain-text lexical shards shipped in the package (~2.5 MiB total,
 * zero binary SQLite blobs in git). On first run (or after a corpus upgrade),
 * the lexical FTS5 SQLite index is materialized atomically into
 * `data/apple-docs.runtime.db` (or `$XDG_CACHE_HOME/apple-docs/` when the
 * install directory is read-only) so git status stays clean and local vector
 * hydration / Xcode indexing stay strictly local.
 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = resolve(MODULE_DIR, '../../..');

export const SEED_DB_RELATIVE_PATH = join('hermes', 'data', 'apple-docs.db');

export const CORPUS_MANIFEST_RELATIVE_PATH = join(
	'hermes',
	'data',
	'corpus.manifest.json',
);

export const RUNTIME_DB_FILENAME = 'apple-docs.runtime.db';

export const DEFAULT_DB_RELATIVE_PATH = join('data', RUNTIME_DB_FILENAME);

const CORPUS_SHARD_NAME_RE = /^symbols-\d{2}\.jsonl\.gz$/;
const MAX_SHARD_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

interface CorpusShardEntry {
	file: string;
	rows?: number;
	compressedBytes?: number;
	uncompressedBytes?: number;
	sha256: string;
}

interface CorpusManifest {
	formatVersion: number;
	corpusSha256: string;
	symbolCount?: number;
	builtAt?: string;
	repairedAt?: string;
	frameworks?: string[];
	shards: CorpusShardEntry[];
}

export interface DbPathOverrides {
	/** Environment to read; defaults to process.env. Injectable for tests. */
	env?: NodeJS.ProcessEnv;
	/** Override the project root; defaults to the module's own root. */
	root?: string;
	/** Injectable writability check for `<root>/data` (defaults to fs.accessSync W_OK). */
	writableCheck?: (dir: string) => boolean;
	/** Override user home directory for XDG fallback tests. */
	homeDir?: string;
	/** Injectable file copy function for testing disk-full/permission failures. */
	copyFn?: (src: string, dest: string) => void;
}

/** SQLite in-memory forms have no path to resolve or create a directory for. */
export const isVirtualDbPath = (dbPath: string): boolean =>
	dbPath === ':memory:' || dbPath.startsWith('file::memory:');

const PLACEHOLDER_RE = /\$\{(extensionPath|PLUGIN_ROOT|PLUGIN_DATA)\}/g;

const defaultWritableCheck = (targetDir: string): boolean => {
	try {
		let probe = resolve(targetDir);
		while (!existsSync(probe)) {
			const parent = dirname(probe);
			if (parent === probe) {
				return false;
			}
			probe = parent;
		}
		if (!statSync(probe).isDirectory()) {
			return false;
		}
		accessSync(probe, constants.W_OK);
		return true;
	} catch {
		return false;
	}
};

const expandDbPathPlaceholders = (
	configured: string,
	root: string,
	env: NodeJS.ProcessEnv,
): { expanded: string; missingPluginData: boolean } => {
	const pluginRoot = env.PLUGIN_ROOT?.trim() || root;
	const rawPluginData = env.PLUGIN_DATA?.trim();
	const pluginData =
		rawPluginData && isAbsolute(rawPluginData) ? rawPluginData : '';
	let missingPluginData = false;
	const expanded = configured.replace(
		PLACEHOLDER_RE,
		(match: string, name: string) => {
			if (name === 'extensionPath') return root;
			if (name === 'PLUGIN_ROOT') return pluginRoot;
			if (name === 'PLUGIN_DATA') {
				if (!pluginData) {
					missingPluginData = true;
					return match;
				}
				return pluginData;
			}
			return match;
		},
	);
	return { expanded, missingPluginData };
};

/**
 * Path to the local lexical seed DB (`hermes/data/apple-docs.db`) used by
 * `scripts/build-index.ts` unless `APPLE_DOCS_DB_PATH` overrides it.
 */
export function resolveSeedDbPath(overrides: DbPathOverrides = {}): string {
	const env = overrides.env ?? process.env;
	const root = overrides.root ?? PROJECT_ROOT;

	const configured = env.APPLE_DOCS_DB_PATH?.trim();
	if (configured && configured.length > 0) {
		if (isVirtualDbPath(configured)) return configured;
		const { expanded, missingPluginData } = expandDbPathPlaceholders(
			configured,
			root,
			env,
		);
		if (!missingPluginData) {
			return resolve(root, expanded);
		}
	}

	return join(root, SEED_DB_RELATIVE_PATH);
}

/**
 * Path to the shipped plain-text corpus manifest (`hermes/data/corpus.manifest.json`).
 */
export function resolveCorpusManifestPath(
	overrides: DbPathOverrides = {},
): string {
	const root = overrides.root ?? PROJECT_ROOT;
	return join(root, CORPUS_MANIFEST_RELATIVE_PATH);
}

export function resolveDbPath(overrides: DbPathOverrides = {}): string {
	const env = overrides.env ?? process.env;
	const root = overrides.root ?? PROJECT_ROOT;

	const configured = env.APPLE_DOCS_DB_PATH?.trim();
	if (configured && configured.length > 0) {
		if (isVirtualDbPath(configured)) return configured;
		const { expanded, missingPluginData } = expandDbPathPlaceholders(
			configured,
			root,
			env,
		);
		if (!missingPluginData) {
			return resolve(root, expanded);
		}
		process.stderr.write(
			'[apple-doc-plugin] Warning: APPLE_DOCS_DB_PATH references ${PLUGIN_DATA}, but PLUGIN_DATA is unset or not an absolute path; falling back to default writable runtime DB resolution.\n',
		);
	}

	const isWritable = overrides.writableCheck ?? defaultWritableCheck;
	const pluginData = env.PLUGIN_DATA?.trim();
	if (pluginData && pluginData.length > 0 && isAbsolute(pluginData)) {
		if (isWritable(pluginData)) {
			return join(pluginData, RUNTIME_DB_FILENAME);
		}
	} else {
		const dataDir = join(root, 'data');
		if (isWritable(dataDir)) {
			return join(root, DEFAULT_DB_RELATIVE_PATH);
		}
	}

	const xdgCache = env.XDG_CACHE_HOME?.trim();
	const baseCache =
		xdgCache && xdgCache.length > 0
			? xdgCache
			: join(overrides.homeDir ?? homedir(), '.cache');
	return join(baseCache, 'apple-docs', RUNTIME_DB_FILENAME);
}

const readMetaValue = (filePath: string, key: string): string | null => {
	if (!existsSync(filePath)) return null;
	let db: Database.Database | undefined;
	try {
		db = new Database(filePath, { readonly: true });
		const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
			| { value?: string }
			| undefined;
		return typeof row?.value === 'string' ? row.value : null;
	} catch {
		return null;
	} finally {
		try {
			db?.close();
		} catch {}
	}
};

const isPathInside = (candidate: string, baseDir: string): boolean => {
	const realBase = realpathSync(baseDir);
	const realCandidate = realpathSync(candidate);
	const rel = relative(realBase, realCandidate);
	return (
		rel !== '' &&
		!rel.startsWith('..') &&
		!rel.startsWith('/') &&
		!isAbsolute(rel)
	);
};

const readCorpusManifest = (manifestPath: string): CorpusManifest => {
	const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
	if (!raw || typeof raw !== 'object') {
		throw new Error('Invalid Apple Docs corpus manifest.');
	}
	const manifest = raw as CorpusManifest;
	if (manifest.formatVersion !== 1) {
		throw new Error(
			`Unsupported Apple Docs corpus formatVersion: ${String(manifest.formatVersion)}`,
		);
	}
	if (
		typeof manifest.corpusSha256 !== 'string' ||
		!manifest.corpusSha256.trim() ||
		!Array.isArray(manifest.shards) ||
		manifest.shards.length === 0
	) {
		throw new Error('Apple Docs corpus manifest is missing shard metadata.');
	}
	for (const entry of manifest.shards) {
		if (
			!entry ||
			typeof entry.file !== 'string' ||
			!CORPUS_SHARD_NAME_RE.test(entry.file) ||
			typeof entry.sha256 !== 'string' ||
			!entry.sha256.trim()
		) {
			throw new Error(
				`Invalid shard entry in Apple Docs corpus manifest: ${String(entry?.file)}`,
			);
		}
	}
	return manifest;
};

const buildRuntimeDbFromCorpus = (
	manifestPath: string,
	manifest: CorpusManifest,
	tmpPath: string,
): void => {
	const dataDir = dirname(manifestPath);
	const db = new Database(tmpPath);
	try {
		db.exec(`
			PRAGMA synchronous = OFF;
			PRAGMA journal_mode = MEMORY;
			PRAGMA temp_store = MEMORY;

			CREATE TABLE meta (
				key TEXT PRIMARY KEY,
				value TEXT
			);

			CREATE TABLE symbols (
				id TEXT PRIMARY KEY,
				framework TEXT NOT NULL,
				title TEXT NOT NULL,
				kind TEXT NOT NULL,
				abstract TEXT,
				path TEXT NOT NULL,
				platforms TEXT,
				is_primary_type INTEGER DEFAULT 0
			);

			CREATE TABLE semantic_items (
				id TEXT PRIMARY KEY,
				framework TEXT NOT NULL,
				title TEXT NOT NULL,
				kind TEXT NOT NULL,
				summary TEXT NOT NULL,
				path TEXT NOT NULL,
				media_url TEXT,
				media_type TEXT,
				embedding BLOB NOT NULL
			);

			CREATE VIRTUAL TABLE symbols_fts USING fts5(
				title,
				framework,
				kind,
				abstract,
				content='symbols',
				content_rowid='rowid',
				tokenize='unicode61 remove_diacritics 2'
			);
		`);

		const insertStmt = db.prepare(
			'INSERT INTO symbols (id, framework, title, kind, abstract, path, platforms, is_primary_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		);
		const insertShard = db.transaction((raw: string, shardFile: string) => {
			let inserted = 0;
			for (const line of raw.split('\n')) {
				if (!line) continue;
				const rec: unknown = JSON.parse(line);
				if (!Array.isArray(rec) || rec.length < 8) {
					throw new Error(
						`Malformed symbol record in corpus shard ${shardFile}: expected array with at least 8 fields`,
					);
				}
				insertStmt.run(
					String(rec[0]),
					String(rec[1]),
					String(rec[2]),
					String(rec[3]),
					String(rec[4] ?? ''),
					String(rec[5]),
					String(rec[6] ?? '[]'),
					Number(rec[7] ?? 0) ? 1 : 0,
				);
				inserted++;
			}
			return inserted;
		});

		let totalSymbols = 0;
		for (const shard of manifest.shards) {
			const shardPath = join(dataDir, shard.file);
			if (!existsSync(shardPath) || !isPathInside(shardPath, dataDir)) {
				throw new Error(`Invalid or missing corpus shard: ${shard.file}`);
			}
			const compressed = readFileSync(shardPath);
			const actualSha = createHash('sha256').update(compressed).digest('hex');
			if (actualSha !== shard.sha256) {
				throw new Error(
					`SHA-256 mismatch for ${shard.file}: expected ${shard.sha256}, got ${actualSha}`,
				);
			}
			const raw = gunzipSync(compressed, {
				maxOutputLength: MAX_SHARD_UNCOMPRESSED_BYTES,
			}).toString('utf8');
			totalSymbols += insertShard(raw, shard.file);
		}

		db.exec(`
			INSERT INTO symbols_fts(symbols_fts) VALUES ('rebuild');

			CREATE TRIGGER symbols_ai AFTER INSERT ON symbols BEGIN
				INSERT INTO symbols_fts(rowid, title, framework, kind, abstract)
				VALUES (new.rowid, new.title, new.framework, new.kind, new.abstract);
			END;

			CREATE TRIGGER symbols_ad AFTER DELETE ON symbols BEGIN
				INSERT INTO symbols_fts(symbols_fts, rowid, title, framework, kind, abstract)
				VALUES('delete', old.rowid, old.title, old.framework, old.kind, old.abstract);
			END;

			CREATE TRIGGER symbols_au AFTER UPDATE ON symbols BEGIN
				INSERT INTO symbols_fts(symbols_fts, rowid, title, framework, kind, abstract)
				VALUES('delete', old.rowid, old.title, old.framework, old.kind, old.abstract);
				INSERT INTO symbols_fts(rowid, title, framework, kind, abstract)
				VALUES (new.rowid, new.title, new.framework, new.kind, new.abstract);
			END;

			CREATE INDEX idx_symbols_path ON symbols(path);
			CREATE INDEX idx_symbols_framework_primary ON symbols(framework, is_primary_type);
			CREATE INDEX idx_symbols_title_nocase ON symbols(title COLLATE NOCASE);
		`);

		const upsertMeta = db.prepare(
			'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
		);
		const metaEntries: Array<[string, string]> = [
			['built_at', String(manifest.builtAt ?? '')],
			['repaired_at', String(manifest.repairedAt ?? '')],
			['frameworks', JSON.stringify(manifest.frameworks ?? [])],
			['has_embeddings', 'false'],
			['semantic_item_count', '0'],
			['symbol_count', String(totalSymbols)],
			['corpus_sha256', manifest.corpusSha256],
		];
		const writeMeta = db.transaction((entries: Array<[string, string]>) => {
			for (const [k, v] of entries) {
				upsertMeta.run(k, v);
			}
		});
		writeMeta(metaEntries);
	} finally {
		db.close();
	}
};

const LOCK_STALE_MS = 120_000;
const LOCK_WAIT_MS = 60_000;
const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

const sleepSync = (ms: number): void => {
	Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
};

const withFileLock = <T>(lockPath: string, fn: () => T): T => {
	mkdirSync(dirname(lockPath), { recursive: true });
	const deadline = Date.now() + LOCK_WAIT_MS;
	let fd: number | null = null;

	while (fd === null) {
		try {
			fd = openSync(lockPath, 'wx');
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code;
			if (code !== 'EEXIST') throw err;
			try {
				const st = statSync(lockPath);
				if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
					try {
						unlinkSync(lockPath);
					} catch {}
					continue;
				}
			} catch (statErr) {
				if ((statErr as NodeJS.ErrnoException).code === 'ENOENT') {
					continue;
				}
			}
			if (Date.now() >= deadline) {
				throw new Error(
					`Timed out waiting for runtime DB materialization lock (${lockPath}) after ${LOCK_WAIT_MS / 1000}s`,
				);
			}
			sleepSync(25);
		}
	}

	try {
		return fn();
	} finally {
		try {
			closeSync(fd);
		} catch {}
		try {
			unlinkSync(lockPath);
		} catch {}
	}
};

/**
 * Ensure the writable runtime database exists and matches the shipped lexical
 * corpus (`hermes/data/apple-docs.db` if present, otherwise plain-text
 * `hermes/data/corpus.manifest.json` + `symbols-*.jsonl.gz` shards), atomically
 * materializing on first run or after a corpus upgrade while stripping stale
 * `-wal`/`-shm` sidecars first. Never touches an explicit `APPLE_DOCS_DB_PATH`
 * or in-memory database.
 */
export function ensureRuntimeDbSeeded(overrides: DbPathOverrides = {}): string {
	const env = overrides.env ?? process.env;
	const root = overrides.root ?? PROJECT_ROOT;
	const target = resolveDbPath(overrides);

	const configured = env.APPLE_DOCS_DB_PATH?.trim();
	const hasExplicitConfigured =
		Boolean(configured && configured.length > 0) &&
		(isVirtualDbPath(configured!) ||
			!expandDbPathPlaceholders(configured!, root, env).missingPluginData);
	if (hasExplicitConfigured || isVirtualDbPath(target)) {
		return target;
	}

	const seedPath = join(root, SEED_DB_RELATIVE_PATH);
	const targetExists = existsSync(target);

	if (existsSync(seedPath) && seedPath !== target) {
		const seedBuiltAt = readMetaValue(seedPath, 'built_at');
		const targetBuiltAt = targetExists
			? readMetaValue(target, 'built_at')
			: null;

		const needsRefresh =
			!targetExists || (seedBuiltAt !== null && seedBuiltAt !== targetBuiltAt);

		if (!needsRefresh) {
			return target;
		}

		mkdirSync(dirname(target), { recursive: true });
		const tmpPath = `${target}.seed.${process.pid}.${Date.now()}.tmp`;
		const copyImpl = overrides.copyFn ?? copyFileSync;
		try {
			copyImpl(seedPath, tmpPath);
			for (const sidecar of [`${target}-wal`, `${target}-shm`]) {
				if (existsSync(sidecar)) {
					try {
						unlinkSync(sidecar);
					} catch {}
				}
			}
			renameSync(tmpPath, target);
		} catch (err) {
			if (existsSync(tmpPath)) {
				try {
					unlinkSync(tmpPath);
				} catch {}
			}
			throw err;
		}

		return target;
	}

	const manifestPath = join(root, CORPUS_MANIFEST_RELATIVE_PATH);
	if (!existsSync(manifestPath)) {
		return target;
	}

	const manifest = readCorpusManifest(manifestPath);
	const isCurrent = (): boolean => {
		if (!existsSync(target)) return false;
		const sha = readMetaValue(target, 'corpus_sha256');
		if (sha !== null) return sha === manifest.corpusSha256;
		const builtAt = readMetaValue(target, 'built_at');
		return !manifest.builtAt || builtAt === manifest.builtAt;
	};

	if (isCurrent()) {
		return target;
	}

	mkdirSync(dirname(target), { recursive: true });
	const lockPath = `${target}.materialize.lock`;
	return withFileLock(lockPath, () => {
		if (isCurrent()) {
			return target;
		}
		const tmpPath = `${target}.seed.${process.pid}.${Date.now()}.tmp`;
		try {
			buildRuntimeDbFromCorpus(manifestPath, manifest, tmpPath);
			for (const sidecar of [`${target}-wal`, `${target}-shm`]) {
				if (existsSync(sidecar)) {
					try {
						unlinkSync(sidecar);
					} catch {}
				}
			}
			renameSync(tmpPath, target);
		} catch (err) {
			if (existsSync(tmpPath)) {
				try {
					unlinkSync(tmpPath);
				} catch {}
			}
			throw err;
		}

		return target;
	});
}

/**
 * Non-throwing wrapper around {@link ensureRuntimeDbSeeded} for startup and
 * diagnostic entry points (`doctor`, `createServer`, CLI commands): logs copy
 * failures (`ENOSPC`, `EACCES`) to stderr and returns `resolveDbPath()` so
 * diagnostics can still report the state instead of crashing at module load.
 */
export function safeEnsureRuntimeDbSeeded(
	overrides: DbPathOverrides = {},
): string {
	try {
		return ensureRuntimeDbSeeded(overrides);
	} catch (err) {
		const fallback = resolveDbPath(overrides);
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(
			`[apple-doc-plugin] Warning: could not seed runtime DB (${msg}); falling back to ${fallback}\n`,
		);
		return fallback;
	}
}
