import assert from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AppleDocsDB } from '../../dist/server/db/database.js';
import {
	buildIndexInfoHandler,
	buildVersionHandler,
} from '../../dist/server/handlers/version.js';
import { levenshteinDistance } from '../../dist/server/services/levenshtein.js';
import {
	areEmbeddingModelsCompatible,
	normalizeEmbeddingModelId,
} from '../../dist/server/services/search/embedding-provider.js';
import { HybridSearchEngine } from '../../dist/server/services/search/hybrid-search.js';
import {
	areEmbeddingModelsCompatible as sharedAreCompatible,
	normalizeEmbeddingModelId as sharedNormalizeModel,
} from '../../dist/server/shared/embedding-models.js';
import { levenshteinDistance as sharedLevenshtein } from '../../dist/server/shared/string-distance.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

test('E3.1: HybridSearchEngine sqlite-vec fastpath returns ANN matches and NEVER calls getSemanticItems (stub DB)', () => {
	let queryNearestCalls = 0;
	const stubDb = {
		assertNotReplaced() {},
		isVecAccelerated() {
			return true;
		},
		getStoredVectorWidth() {
			return 768;
		},
		getObservedWidthMismatch() {
			return null;
		},
		queryVectorNearest(_queryVec, _limit, _framework) {
			queryNearestCalls += 1;
			return [
				{
					id: 'sym-/documentation/swiftui/navigationstack',
					framework: 'SwiftUI',
					title: 'NavigationStack',
					kind: 'struct',
					summary: 'A view that displays a root view.',
					path: '/documentation/swiftui/navigationstack',
					similarity: 0.92,
				},
				{
					id: 'sym-/documentation/swiftui/lowscore',
					framework: 'SwiftUI',
					title: 'LowScore',
					kind: 'struct',
					summary: 'Below threshold.',
					path: '/documentation/swiftui/lowscore',
					similarity: 0.2,
				},
			];
		},
		getSemanticItems() {
			throw new Error(
				'getSemanticItems() must NOT be called when sqlite-vec fastpath is active',
			);
		},
	};

	const engine = new HybridSearchEngine(stubDb, { apiKey: null });
	const queryVec = new Float32Array(768);
	queryVec[0] = 1.0;

	const matches = engine.searchSemanticWithVector(queryVec, undefined, 5, 0.65);

	assert.strictEqual(queryNearestCalls, 1);
	assert.strictEqual(matches.length, 1);
	assert.strictEqual(matches[0].id, '/documentation/swiftui/navigationstack');
	assert.strictEqual(matches[0].title, 'NavigationStack');
	assert.strictEqual(matches[0].similarity, 0.92);
});

test('E3.1: HybridSearchEngine sqlite-vec fastpath skips getSemanticItems on real AppleDocsDB', (t) => {
	const db = new AppleDocsDB(':memory:');
	try {
		if (!db.isVecAccelerated()) {
			t.skip('sqlite-vec extension unavailable in this environment');
			return;
		}

		for (let i = 0; i < 5; i++) {
			const vec = new Float32Array(768);
			vec[0] = 1.0 - i * 0.05;
			vec[1] = i * 0.05;
			db.insertSemanticItem({
				id: `sym-/documentation/swiftui/view${i}`,
				framework: 'SwiftUI',
				title: `View${i}`,
				kind: 'struct',
				summary: `Summary ${i}`,
				path: `/documentation/swiftui/view${i}`,
				embedding: vec,
			});
		}

		db.getSemanticItems = () => {
			throw new Error('getSemanticItems() must NOT be invoked on ANN fastpath');
		};

		const engine = new HybridSearchEngine(db, { apiKey: null });
		const queryVec = new Float32Array(768);
		queryVec[0] = 1.0;

		const unfiltered = engine.searchSemanticWithVector(
			queryVec,
			undefined,
			3,
			0.5,
		);
		assert.strictEqual(unfiltered.length, 3);
		assert.strictEqual(unfiltered[0].id, '/documentation/swiftui/view0');

		const filtered = engine.searchSemanticWithVector(
			queryVec,
			'SwiftUI',
			3,
			0.5,
		);
		assert.strictEqual(filtered.length, 3);
		assert.strictEqual(filtered[0].framework, 'SwiftUI');
	} finally {
		db.close();
	}
});

test('E3.1: stale-width corpus exits early without calling getSemanticItems', () => {
	const stubDb = {
		assertNotReplaced() {},
		isVecAccelerated() {
			return true;
		},
		getStoredVectorWidth() {
			return 3072;
		},
		hasVectorsOfWidth() {
			return false;
		},
		getSemanticItemCount() {
			return 118255;
		},
		getSemanticItems() {
			throw new Error(
				'getSemanticItems() must NOT be called on uniform width mismatch',
			);
		},
	};

	const engine = new HybridSearchEngine(stubDb, { apiKey: null });
	const queryVec = new Float32Array(768);
	queryVec[0] = 1.0;

	const matches = engine.searchSemanticWithVector(queryVec);
	assert.deepStrictEqual(matches, []);
});

test('E1.4: src/server/db/database.ts (and all src/server/db/*.ts) contain zero ../services/ imports', () => {
	const dbDir = join(REPO_ROOT, 'src/server/db');
	const dbFiles = readdirSync(dbDir).filter((f) => f.endsWith('.ts'));
	assert.ok(dbFiles.includes('database.ts'));

	for (const file of dbFiles) {
		const content = readFileSync(join(dbDir, file), 'utf8');
		assert.doesNotMatch(
			content,
			/from\s+['"]\.\.\/services\//,
			`src/server/db/${file} must not import upward from ../services/`,
		);
	}

	// Verify shared modules and service re-exports are identical functions
	assert.strictEqual(levenshteinDistance, sharedLevenshtein);
	assert.strictEqual(normalizeEmbeddingModelId, sharedNormalizeModel);
	assert.strictEqual(areEmbeddingModelsCompatible, sharedAreCompatible);
});

test('E1.5: search services emit warnings via structured logger, never direct console.warn', () => {
	for (const relPath of [
		'src/server/services/search/hybrid-search.ts',
		'src/server/services/search/semantic-search.ts',
	]) {
		const content = readFileSync(join(REPO_ROOT, relPath), 'utf8');
		assert.doesNotMatch(
			content,
			/\bconsole\.warn\s*\(/,
			`${relPath} must not call console.warn directly`,
		);
	}
});

test('E3.2+E3.3: schema creates idx_symbols_framework_primary and idx_symbols_title_nocase', () => {
	const db = new AppleDocsDB(':memory:');
	try {
		const rawDb = db.db;
		const rows = rawDb
			.prepare(
				"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'symbols'",
			)
			.all();
		const names = new Set(rows.map((r) => r.name));
		assert.ok(
			names.has('idx_symbols_framework_primary'),
			'expected idx_symbols_framework_primary index',
		);
		assert.ok(
			names.has('idx_symbols_title_nocase'),
			'expected idx_symbols_title_nocase index',
		);
	} finally {
		db.close();
	}
});

test('H4.1: buildVersionHandler skips expensive health scans used only by index_info', async () => {
	const db = new AppleDocsDB(':memory:');
	try {
		db.insertSymbol({
			id: '/documentation/swiftui/view',
			framework: 'SwiftUI',
			title: 'View',
			kind: 'protocol',
			abstract: 'A type that represents part of your UI.',
			path: '/documentation/swiftui/view',
			platforms: ['iOS'],
			isPrimaryType: true,
		});

		const origUnknown = db.countUnknownKind.bind(db);
		const origMismatch = db.countFrameworkPathMismatches.bind(db);
		const origDist = db.getKindDistribution.bind(db);

		db.countUnknownKind = () => {
			throw new Error('get_version must NOT call countUnknownKind()');
		};
		db.countFrameworkPathMismatches = () => {
			throw new Error(
				'get_version must NOT call countFrameworkPathMismatches()',
			);
		};
		db.getKindDistribution = () => {
			throw new Error('get_version must NOT call getKindDistribution()');
		};

		const versionRes = await buildVersionHandler({ db })();
		assert.match(versionRes.content[0].text, /Indexed Symbols: 1/);

		// Restore and confirm index_info still uses all three
		db.countUnknownKind = origUnknown;
		db.countFrameworkPathMismatches = origMismatch;
		db.getKindDistribution = origDist;

		const infoRes = await buildIndexInfoHandler({ db })();
		assert.match(infoRes.content[0].text, /Kind Distribution/);
		assert.match(infoRes.content[0].text, /protocol: 1/);
	} finally {
		db.close();
	}
});
