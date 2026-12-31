import assert from 'node:assert';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
	CORPUS_MANIFEST_RELATIVE_PATH,
	DEFAULT_DB_RELATIVE_PATH,
	PROJECT_ROOT,
	SEED_DB_RELATIVE_PATH,
	ensureRuntimeDbSeeded,
	isVirtualDbPath,
	resolveCorpusManifestPath,
	resolveDbPath,
	resolveSeedDbPath,
	safeEnsureRuntimeDbSeeded,
} from '../../dist/server/db/db-path.js';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);

// The repository root, derived from this test file rather than from cwd: the
// resolver must agree with the repo layout whatever directory the caller is in.
const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../..',
);

test('resolveSeedDbPath points to hermes/data/apple-docs.db while resolveDbPath points to data/apple-docs.runtime.db when writable', () => {
	const seed = resolveSeedDbPath({ env: {} });
	const resolved = resolveDbPath({ env: {}, writableCheck: () => true });

	assert.strictEqual(
		seed,
		path.join(REPO_ROOT, 'hermes', 'data', 'apple-docs.db'),
		'seed must be hermes/data/apple-docs.db under the project root',
	);
	assert.strictEqual(
		resolved,
		path.join(REPO_ROOT, 'data', 'apple-docs.runtime.db'),
		'default runtime must be data/apple-docs.runtime.db when project data dir is writable',
	);
	assert.strictEqual(
		PROJECT_ROOT,
		REPO_ROOT,
		'the module must locate the project root itself',
	);
	assert.strictEqual(
		SEED_DB_RELATIVE_PATH,
		path.join('hermes', 'data', 'apple-docs.db'),
	);
	assert.strictEqual(
		CORPUS_MANIFEST_RELATIVE_PATH,
		path.join('hermes', 'data', 'corpus.manifest.json'),
	);
	assert.strictEqual(
		DEFAULT_DB_RELATIVE_PATH,
		path.join('data', 'apple-docs.runtime.db'),
	);
	assert.ok(
		fs.existsSync(resolveCorpusManifestPath()),
		'the shipped plain-text corpus manifest must be found from resolveCorpusManifestPath()',
	);
	assert.strictEqual(
		fs.existsSync(seed),
		false,
		'no binary hermes/data/apple-docs.db should be tracked in git',
	);
});

test('resolveDbPath falls back to XDG_CACHE_HOME when project data dir is read-only', () => {
	const resolved = resolveDbPath({
		env: { XDG_CACHE_HOME: '/tmp/xdg-cache' },
		writableCheck: () => false,
	});
	assert.strictEqual(
		resolved,
		'/tmp/xdg-cache/apple-docs/apple-docs.runtime.db',
	);

	const fallbackHome = resolveDbPath({
		env: {},
		writableCheck: () => false,
		homeDir: '/home/testuser',
	});
	assert.strictEqual(
		fallbackHome,
		'/home/testuser/.cache/apple-docs/apple-docs.runtime.db',
	);
});

test('APPLE_DOCS_DB_PATH replaces the default', () => {
	assert.strictEqual(
		resolveDbPath({ env: { APPLE_DOCS_DB_PATH: '/srv/indexes/custom.db' } }),
		'/srv/indexes/custom.db',
	);
});

test('a ${extensionPath}, ${PLUGIN_ROOT}, or ${PLUGIN_DATA} prefix expands cleanly', () => {
	assert.strictEqual(
		resolveDbPath({
			env: { APPLE_DOCS_DB_PATH: '${extensionPath}/data/custom.db' },
		}),
		path.join(REPO_ROOT, 'data', 'custom.db'),
		'the MCP config convention must keep working',
	);
	assert.strictEqual(
		resolveDbPath({
			env: {
				PLUGIN_ROOT: '/opt/plugins/apple-doc-plugin',
				APPLE_DOCS_DB_PATH: '${PLUGIN_ROOT}/data/from-root.db',
			},
		}),
		'/opt/plugins/apple-doc-plugin/data/from-root.db',
	);
	assert.strictEqual(
		resolveDbPath({
			env: {
				PLUGIN_DATA: '/var/agy/plugin-data/apple-doc-plugin',
				APPLE_DOCS_DB_PATH: '${PLUGIN_DATA}/persisted.db',
			},
		}),
		'/var/agy/plugin-data/apple-doc-plugin/persisted.db',
	);
});

test('PLUGIN_DATA takes precedence over <root>/data when APPLE_DOCS_DB_PATH is unset so installed Antigravity plugins survive upgrades', () => {
	assert.strictEqual(
		resolveDbPath({
			env: { PLUGIN_DATA: '/var/agy/plugin-data/apple-doc-plugin' },
			writableCheck: () => true,
		}),
		'/var/agy/plugin-data/apple-doc-plugin/apple-docs.runtime.db',
	);

	// Falls back cleanly if PLUGIN_DATA is reported non-writable
	assert.strictEqual(
		resolveDbPath({
			env: {
				PLUGIN_DATA: '/readonly/plugin-data',
				XDG_CACHE_HOME: '/tmp/xdg-cache',
			},
			writableCheck: () => false,
		}),
		'/tmp/xdg-cache/apple-docs/apple-docs.runtime.db',
	);
});

test('a relative override resolves against the project root, not the cwd', () => {
	assert.strictEqual(
		resolveDbPath({ env: { APPLE_DOCS_DB_PATH: 'data/other.db' } }),
		path.join(REPO_ROOT, 'data', 'other.db'),
	);
});

test('an in-memory path is returned untouched', () => {
	assert.strictEqual(
		resolveDbPath({ env: { APPLE_DOCS_DB_PATH: ':memory:' } }),
		':memory:',
	);
	assert.strictEqual(
		resolveDbPath({
			env: { APPLE_DOCS_DB_PATH: 'file::memory:?cache=shared' },
		}),
		'file::memory:?cache=shared',
	);
	assert.strictEqual(isVirtualDbPath(':memory:'), true);
	assert.strictEqual(isVirtualDbPath('file::memory:?cache=shared'), true);
	assert.strictEqual(isVirtualDbPath('/tmp/apple-docs.db'), false);
});

test('ensureRuntimeDbSeeded copies seed DB, strips stale WAL sidecars, refreshes when built_at changes, and never touches explicit APPLE_DOCS_DB_PATH', () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-seed-'));
	try {
		const dataDir = path.join(tmpRoot, 'data');
		const seedDir = path.join(tmpRoot, 'hermes', 'data');
		fs.mkdirSync(dataDir, { recursive: true });
		fs.mkdirSync(seedDir, { recursive: true });
		const seedPath = path.join(seedDir, 'apple-docs.db');
		const runtimePath = path.join(dataDir, 'apple-docs.runtime.db');

		const createSeed = (builtAt, marker) => {
			if (fs.existsSync(seedPath)) fs.unlinkSync(seedPath);
			const sdb = new Database(seedPath);
			sdb.exec(
				'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE symbols (id TEXT PRIMARY KEY);',
			);
			sdb
				.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
				.run('built_at', builtAt);
			sdb.prepare('INSERT INTO symbols (id) VALUES (?)').run(marker);
			sdb.close();
		};

		createSeed('2026-11-08T00:00:00.000Z', 'sym-v1');
		fs.writeFileSync(`${runtimePath}-wal`, 'corrupt-stale-wal-bytes');
		fs.writeFileSync(`${runtimePath}-shm`, 'corrupt-stale-shm-bytes');

		const seeded = ensureRuntimeDbSeeded({
			env: {},
			root: tmpRoot,
			writableCheck: () => true,
		});
		assert.strictEqual(seeded, runtimePath);
		assert.ok(fs.existsSync(runtimePath), 'runtime DB must be created');
		assert.strictEqual(
			fs.existsSync(`${runtimePath}-wal`),
			false,
			'stale WAL sidecar must be stripped before seed rename',
		);
		assert.strictEqual(
			fs.existsSync(`${runtimePath}-shm`),
			false,
			'stale SHM sidecar must be stripped before seed rename',
		);

		const rdb1 = new Database(runtimePath, { readonly: true });
		assert.strictEqual(
			rdb1.prepare("SELECT value FROM meta WHERE key = 'built_at'").get().value,
			'2026-11-08T00:00:00.000Z',
		);
		rdb1.close();

		createSeed('2026-11-10T12:00:00.000Z', 'sym-v2');
		ensureRuntimeDbSeeded({
			env: {},
			root: tmpRoot,
			writableCheck: () => true,
		});

		const rdb2 = new Database(runtimePath, { readonly: true });
		assert.strictEqual(
			rdb2.prepare("SELECT value FROM meta WHERE key = 'built_at'").get().value,
			'2026-11-10T12:00:00.000Z',
		);
		assert.strictEqual(
			rdb2.prepare('SELECT id FROM symbols').get().id,
			'sym-v2',
		);
		rdb2.close();

		const customPath = path.join(tmpRoot, 'custom-fixture.db');
		const resCustom = ensureRuntimeDbSeeded({
			env: { APPLE_DOCS_DB_PATH: customPath },
			root: tmpRoot,
		});
		assert.strictEqual(resCustom, customPath);
		assert.strictEqual(
			fs.existsSync(customPath),
			false,
			'custom APPLE_DOCS_DB_PATH must not be overwritten with seed DB',
		);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

// I1: the app and every repair script must agree on which file they are
// talking about, or doctor tells a custom-path user to fix a different index.
test('no entry point or script hardcodes the default index path', () => {
	const sources = [
		'scripts/embed-index.ts',
		'scripts/repair-index.ts',
		'scripts/doctor.ts',
		'src/server/app.ts',
	];

	for (const relative of sources) {
		const source = fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');
		assert.doesNotMatch(
			source,
			/data\/apple-docs(\.runtime)?\.db/,
			`${relative} must resolve the db path through db-path.ts, not a literal`,
		);
		assert.match(
			source,
			/resolveDbPath|ensureRuntimeDbSeeded/i,
			`${relative} must call resolveDbPath() or (safe)EnsureRuntimeDbSeeded()`,
		);
	}

	const buildSource = fs.readFileSync(
		path.join(REPO_ROOT, 'scripts/build-index.ts'),
		'utf8',
	);
	assert.doesNotMatch(buildSource, /data\/apple-docs\.db/);
	assert.match(buildSource, /resolveSeedDbPath/);
});

test('safeEnsureRuntimeDbSeeded degrades gracefully to resolveDbPath when seed copy throws ENOSPC', () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-enospc-'));
	try {
		const dataDir = path.join(tmpRoot, 'data');
		const seedDir = path.join(tmpRoot, 'hermes', 'data');
		fs.mkdirSync(dataDir, { recursive: true });
		fs.mkdirSync(seedDir, { recursive: true });
		const seedPath = path.join(seedDir, 'apple-docs.db');
		const sdb = new Database(seedPath);
		sdb.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);');
		sdb.close();

		const res = safeEnsureRuntimeDbSeeded({
			env: {},
			root: tmpRoot,
			writableCheck: () => true,
			copyFn: () => {
				const err = new Error('ENOSPC: no space left on device');
				err.code = 'ENOSPC';
				throw err;
			},
		});
		assert.strictEqual(res, path.join(dataDir, 'apple-docs.runtime.db'));
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test('ensureRuntimeDbSeeded materializes from .jsonl.gz shards, verifies SHA-256, and preserves vectors when unchanged', () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-shards-'));
	try {
		const dataDir = path.join(tmpRoot, 'data');
		const shardDir = path.join(tmpRoot, 'hermes', 'data');
		fs.mkdirSync(dataDir, { recursive: true });
		fs.mkdirSync(shardDir, { recursive: true });

		const writeCorpus = (title, builtAt) => {
			const line =
				JSON.stringify([
					'/documentation/swiftui/view',
					'SwiftUI',
					title,
					'protocol',
					'A type that represents part of your app user interface.',
					'/documentation/swiftui/view',
					'["iOS","macOS"]',
					1,
				]) + '\n';
			const gz = gzipSync(Buffer.from(line, 'utf8'));
			const sha = createHash('sha256').update(gz).digest('hex');
			fs.writeFileSync(path.join(shardDir, 'symbols-01.jsonl.gz'), gz);
			const corpusSha = createHash('sha256')
				.update(`symbols-01.jsonl.gz:${sha}\n`)
				.digest('hex');
			fs.writeFileSync(
				path.join(shardDir, 'corpus.manifest.json'),
				JSON.stringify({
					formatVersion: 1,
					corpusSha256: corpusSha,
					symbolCount: 1,
					builtAt,
					repairedAt: builtAt,
					frameworks: ['SwiftUI'],
					shards: [{ file: 'symbols-01.jsonl.gz', rows: 1, sha256: sha }],
				}),
			);
		};

		writeCorpus('View', '2026-12-31T00:00:00.000Z');
		const runtimePath = ensureRuntimeDbSeeded({
			env: {},
			root: tmpRoot,
			writableCheck: () => true,
		});
		assert.ok(fs.existsSync(runtimePath));

		const db1 = new Database(runtimePath);
		const row = db1
			.prepare("SELECT title FROM symbols_fts WHERE symbols_fts MATCH 'View'")
			.get();
		assert.strictEqual(row.title, 'View');
		// Insert a local semantic marker to prove an unchanged corpus skips rebuild
		db1
			.prepare(
				'INSERT INTO semantic_items (id, framework, title, kind, summary, path, embedding) VALUES (?, ?, ?, ?, ?, ?, ?)',
			)
			.run(
				'vec-1',
				'SwiftUI',
				'View',
				'protocol',
				'summary',
				'/documentation/swiftui/view',
				Buffer.alloc(16),
			);
		db1.close();

		// Second call with identical corpusSha256 must preserve local semantic_items
		ensureRuntimeDbSeeded({
			env: {},
			root: tmpRoot,
			writableCheck: () => true,
		});
		const db2 = new Database(runtimePath, { readonly: true });
		assert.strictEqual(
			db2.prepare('SELECT COUNT(*) AS c FROM semantic_items').get().c,
			1,
		);
		const indexNames = db2
			.prepare(
				"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'symbols'",
			)
			.all()
			.map((r) => r.name);
		assert.ok(
			indexNames.includes('idx_symbols_path'),
			'materialized DB must include idx_symbols_path',
		);
		assert.ok(
			indexNames.includes('idx_symbols_framework_primary'),
			'materialized DB must include idx_symbols_framework_primary',
		);
		assert.ok(
			indexNames.includes('idx_symbols_title_nocase'),
			'materialized DB must include idx_symbols_title_nocase',
		);
		db2.close();

		// Malformed shard record (< 8 fields) fails closed
		const badGz = gzipSync(Buffer.from('["too","short"]\n', 'utf8'));
		const badSha = createHash('sha256').update(badGz).digest('hex');
		fs.writeFileSync(path.join(shardDir, 'symbols-01.jsonl.gz'), badGz);
		fs.writeFileSync(
			path.join(shardDir, 'corpus.manifest.json'),
			JSON.stringify({
				formatVersion: 1,
				corpusSha256: createHash('sha256')
					.update(`symbols-01.jsonl.gz:${badSha}\n`)
					.digest('hex'),
				symbolCount: 1,
				builtAt: '2026-12-31T06:00:00.000Z',
				repairedAt: '2026-12-31T06:00:00.000Z',
				frameworks: ['SwiftUI'],
				shards: [{ file: 'symbols-01.jsonl.gz', rows: 1, sha256: badSha }],
			}),
		);
		assert.throws(
			() =>
				ensureRuntimeDbSeeded({
					env: {},
					root: tmpRoot,
					writableCheck: () => true,
				}),
			/Malformed symbol record/,
		);

		// Tampered shard fails closed on corpus refresh
		writeCorpus('ViewV2', '2026-12-31T12:00:00.000Z');
		fs.writeFileSync(
			path.join(shardDir, 'symbols-01.jsonl.gz'),
			Buffer.from('corrupt-bytes'),
		);
		assert.throws(
			() =>
				ensureRuntimeDbSeeded({
					env: {},
					root: tmpRoot,
					writableCheck: () => true,
				}),
			/SHA-256 mismatch/,
		);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test('README documents data/apple-docs.runtime.db and XDG_CACHE_HOME fallback', () => {
	const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
	assert.match(readme, /data\/apple-docs\.runtime\.db/);
	assert.match(readme, /XDG_CACHE_HOME/);
});

test('resolveDbPath walks up to nearest existing ancestor for nested uncreated PLUGIN_DATA and rejects non-directory ancestors or relative PLUGIN_DATA', () => {
	const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-nested-'));
	try {
		const nestedPluginData = path.join(tmpBase, 'a', 'b', 'c', 'plugin-data');
		assert.strictEqual(fs.existsSync(path.join(tmpBase, 'a')), false);
		assert.strictEqual(
			resolveDbPath({
				env: { PLUGIN_DATA: nestedPluginData },
				root: '/nonexistent/readonly-root',
			}),
			path.join(nestedPluginData, 'apple-docs.runtime.db'),
		);

		// Ancestor that is a regular file is not writable as a directory
		const regularFile = path.join(tmpBase, 'not-a-dir');
		fs.writeFileSync(regularFile, 'hi');
		const underFile = path.join(regularFile, 'nested', 'plugin-data');
		assert.strictEqual(
			resolveDbPath({
				env: {
					PLUGIN_DATA: underFile,
					XDG_CACHE_HOME: path.join(tmpBase, 'xdg'),
				},
				root: '/nonexistent/readonly-root',
			}),
			path.join(tmpBase, 'xdg', 'apple-docs', 'apple-docs.runtime.db'),
		);

		// Relative PLUGIN_DATA must not be used as a root
		assert.strictEqual(
			resolveDbPath({
				env: { PLUGIN_DATA: 'relative/plugin-data' },
				root: tmpBase,
				writableCheck: () => true,
			}),
			path.join(tmpBase, 'data', 'apple-docs.runtime.db'),
		);
	} finally {
		fs.rmSync(tmpBase, { recursive: true, force: true });
	}
});

test('placeholder expansion preserves $& and $$ metacharacters and falls back cleanly with stderr warning when ${PLUGIN_DATA} is unset', () => {
	const { expandLauncherDbPath } = require(
		path.join(REPO_ROOT, 'bin/launcher.cjs'),
	);
	const dollarPluginData = '/var/agy/dir$&$$/plugin-data';
	const dollarPluginRoot = '/opt/plugins/root$&$$';

	assert.strictEqual(
		resolveDbPath({
			env: {
				PLUGIN_DATA: dollarPluginData,
				APPLE_DOCS_DB_PATH: '${PLUGIN_DATA}/runtime.db',
			},
		}),
		path.join(dollarPluginData, 'runtime.db'),
	);
	assert.strictEqual(
		resolveDbPath({
			env: {
				PLUGIN_ROOT: dollarPluginRoot,
				APPLE_DOCS_DB_PATH: '${PLUGIN_ROOT}/data/custom.db',
			},
		}),
		path.join(dollarPluginRoot, 'data', 'custom.db'),
	);
	assert.strictEqual(
		expandLauncherDbPath('${PLUGIN_DATA}/runtime.db', {
			root: '/opt/plugin',
			env: { PLUGIN_DATA: dollarPluginData },
		}),
		`${dollarPluginData}/runtime.db`,
	);
	assert.strictEqual(
		expandLauncherDbPath('${PLUGIN_ROOT}/data/custom.db', {
			root: '/opt/plugin',
			env: { PLUGIN_ROOT: dollarPluginRoot },
		}),
		`${dollarPluginRoot}/data/custom.db`,
	);

	// Unset ${PLUGIN_DATA} in APPLE_DOCS_DB_PATH warns on stderr and falls back
	const warnings = [];
	const origWrite = process.stderr.write.bind(process.stderr);
	process.stderr.write = (chunk) => {
		warnings.push(String(chunk));
		return true;
	};
	try {
		const fallbackPath = resolveDbPath({
			env: {
				APPLE_DOCS_DB_PATH: '${PLUGIN_DATA}/apple-docs.runtime.db',
				XDG_CACHE_HOME: '/tmp/xdg-fallback',
			},
			writableCheck: () => false,
		});
		assert.strictEqual(
			fallbackPath,
			'/tmp/xdg-fallback/apple-docs/apple-docs.runtime.db',
		);
		assert.ok(
			warnings.some((w) => w.includes('PLUGIN_DATA')),
			'must emit clear stderr warning when ${PLUGIN_DATA} is unset',
		);
	} finally {
		process.stderr.write = origWrite;
	}
});

test('bin/launcher.cjs resolveBootstrapStateDir is pure, walks nested ancestors, and scopes tmpdir per UID and root hash', () => {
	const { resolveBootstrapStateDir, isDirWritable } = require(
		path.join(REPO_ROOT, 'bin/launcher.cjs'),
	);
	const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-boot-'));
	try {
		const uncreatedNested = path.join(tmpBase, 'deep', 'nested', 'state');
		assert.strictEqual(isDirWritable(uncreatedNested), true);

		const resolvedNested = resolveBootstrapStateDir({
			root: '/readonly/plugin-root',
			env: { PLUGIN_DATA: uncreatedNested },
			writableCheck: (dir) => dir === uncreatedNested,
		});
		assert.strictEqual(resolvedNested, uncreatedNested);
		assert.strictEqual(
			fs.existsSync(path.join(tmpBase, 'deep')),
			false,
			'resolveBootstrapStateDir must be pure and never create directories',
		);

		const fallback1 = resolveBootstrapStateDir({
			root: '/readonly/plugin-root-a',
			env: {},
			writableCheck: () => false,
		});
		const fallback2 = resolveBootstrapStateDir({
			root: '/readonly/plugin-root-b',
			env: {},
			writableCheck: () => false,
		});
		assert.notStrictEqual(fallback1, fallback2);
		assert.strictEqual(
			fs.existsSync(fallback1),
			false,
			'tmpdir fallback must not be created inside pure resolveBootstrapStateDir',
		);
		const uid =
			typeof process.getuid === 'function' ? String(process.getuid()) : '';
		if (uid) {
			assert.match(
				path.basename(fallback1),
				new RegExp(`^apple-doc-plugin-${uid}-[0-9a-f]{12}$`),
			);
		}
	} finally {
		fs.rmSync(tmpBase, { recursive: true, force: true });
	}
});
