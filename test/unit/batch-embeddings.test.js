import assert from 'node:assert';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppleDocsDB } from '../../dist/server/db/database.js';
import {
	buildBatchEmbedRequestLine,
	embedSymbolsWithGeminiBatch,
	estimateEmbeddingTokens,
	extractResponsesFile,
	normalizeBatchState,
	parseBatchOutputLine,
	partitionCandidatesIntoShards,
} from '../../dist/server/services/batch-embeddings.js';
import { GeminiSemanticSearch } from '../../dist/server/services/search/semantic-search.js';

function makeTempDir(prefix = 'apple-docs-batch-test-') {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function seedSymbols(db, count) {
	for (let i = 0; i < count; i++) {
		db.insertSymbol({
			id: `/documentation/swiftui/symbol${i}`,
			framework: i % 2 === 0 ? 'SwiftUI' : 'FoundationModels',
			title: `Symbol${i}`,
			kind: i % 3 === 0 ? 'struct' : 'method',
			abstract:
				i % 3 === 0
					? `A SwiftUI view component number ${i} that renders adaptive content.`
					: '',
			path: `/documentation/swiftui/symbol${i}`,
			platforms: ['iOS 27.0+'],
			isPrimaryType: i % 3 === 0,
		});
	}
}

function unitVector(dims, hotIndex = 0) {
	const arr = new Array(dims).fill(0);
	arr[hotIndex % dims] = 1;
	return arr;
}

test('buildBatchEmbedRequestLine formats gemini-embedding-2 prompt without taskType', () => {
	const line = buildBatchEmbedRequestLine(
		{
			id: '/documentation/swiftui/view',
			title: 'View',
			kind: 'protocol',
			framework: 'SwiftUI',
			abstract: 'A type that represents part of your app’s user interface.',
			path: '/documentation/swiftui/view',
		},
		{
			modelResource: 'models/gemini-embedding-2',
			dimensions: 768,
			isEmbedding2: true,
		},
	);

	const parsed = JSON.parse(line);
	assert.strictEqual(parsed.key, 'sym-/documentation/swiftui/view');
	assert.strictEqual(parsed.request.model, 'models/gemini-embedding-2');
	assert.strictEqual(parsed.request.outputDimensionality, 768);
	assert.strictEqual(parsed.request.taskType, undefined);
	assert.strictEqual(
		parsed.request.content.parts[0].text,
		'title: View | text: A type that represents part of your app’s user interface.',
	);
});

test('buildBatchEmbedRequestLine uses taskType and title for gemini-embedding-001', () => {
	const line = buildBatchEmbedRequestLine(
		{
			id: '/documentation/foundation/url',
			title: 'URL',
			kind: 'struct',
			framework: 'Foundation',
			abstract: 'A value that identifies the location of a resource.',
			path: '/documentation/foundation/url',
		},
		{
			modelResource: 'models/gemini-embedding-001',
			dimensions: 768,
			isEmbedding2: false,
		},
	);

	const parsed = JSON.parse(line);
	assert.strictEqual(parsed.request.taskType, 'RETRIEVAL_DOCUMENT');
	assert.strictEqual(parsed.request.title, 'URL');
	assert.strictEqual(
		parsed.request.content.parts[0].text,
		'A value that identifies the location of a resource.',
	);
});

test('partitionCandidatesIntoShards enforces both token and item ceilings', () => {
	const candidates = Array.from({ length: 10 }, (_, i) => ({
		id: `/documentation/swiftui/item${i}`,
		title: `Item${i}`,
		kind: 'struct',
		framework: 'SwiftUI',
		abstract: 'x'.repeat(120),
		path: `/documentation/swiftui/item${i}`,
	}));

	const singleTokens = estimateEmbeddingTokens(
		`title: Item0 | text: ${'x'.repeat(120)}`,
	);
	const byTokens = partitionCandidatesIntoShards(candidates, {
		maxTokensPerJob: singleTokens * 3,
		maxItemsPerJob: 100,
		isEmbedding2: true,
	});
	assert.strictEqual(byTokens.length, 4);
	assert.deepStrictEqual(
		byTokens.map((s) => s.candidates.length),
		[3, 3, 3, 1],
	);

	const byItems = partitionCandidatesIntoShards(candidates, {
		maxTokensPerJob: 1_000_000,
		maxItemsPerJob: 4,
		isEmbedding2: true,
	});
	assert.strictEqual(byItems.length, 3);
	assert.deepStrictEqual(
		byItems.map((s) => s.candidates.length),
		[4, 4, 2],
	);
});

test('normalizeBatchState and extractResponsesFile cover all documented REST/SDK shapes', () => {
	assert.strictEqual(
		normalizeBatchState({ metadata: { state: 'BATCH_STATE_SUCCEEDED' } }),
		'BATCH_STATE_SUCCEEDED',
	);
	assert.strictEqual(
		normalizeBatchState({ state: 'JOB_STATE_RUNNING' }),
		'JOB_STATE_RUNNING',
	);
	assert.strictEqual(
		extractResponsesFile({ response: { responsesFile: 'files/out-1' } }),
		'files/out-1',
	);
	assert.strictEqual(
		extractResponsesFile({
			response: { output: { responsesFile: 'files/out-2' } },
		}),
		'files/out-2',
	);
	assert.strictEqual(
		extractResponsesFile({
			metadata: { output: { responsesFile: 'files/out-3' } },
		}),
		'files/out-3',
	);
	assert.strictEqual(
		extractResponsesFile({ dest: { fileName: 'files/out-4' } }),
		'files/out-4',
	);
});

test('parseBatchOutputLine handles keyed, positional, error, dimension mismatch, and L2 normalization', () => {
	const keyed = parseBatchOutputLine(
		JSON.stringify({
			key: 'sym-a',
			response: { embedding: { values: [0.6, 0.8] } },
		}),
		'sym-fallback',
		{ expectedDimensions: 2, isEmbedding2: true },
	);
	assert.strictEqual(keyed.key, 'sym-a');
	assert.strictEqual(keyed.error, undefined);
	assert.strictEqual(keyed.vector.length, 2);
	assert.ok(Math.abs(keyed.vector[0] - 0.6) < 1e-6);

	// Positional fallback + L2 normalization for gemini-embedding-001 truncated dims
	const positional = parseBatchOutputLine(
		JSON.stringify({
			response: { embedding: { values: [3, 4] } },
		}),
		'sym-pos',
		{ expectedDimensions: 2, isEmbedding2: false },
	);
	assert.strictEqual(positional.key, 'sym-pos');
	assert.ok(Math.abs(positional.vector[0] - 0.6) < 1e-6);
	assert.ok(Math.abs(positional.vector[1] - 0.8) < 1e-6);

	const errored = parseBatchOutputLine(
		JSON.stringify({ key: 'sym-err', error: { code: 400, message: 'bad' } }),
		undefined,
		{ expectedDimensions: 2, isEmbedding2: true },
	);
	assert.strictEqual(errored.vector, null);
	assert.match(errored.error, /\[400\] bad/);

	const wrongDims = parseBatchOutputLine(
		JSON.stringify({
			key: 'sym-bad-dim',
			response: { embedding: { values: [1, 2, 3] } },
		}),
		undefined,
		{ expectedDimensions: 2, isEmbedding2: true },
	);
	assert.strictEqual(wrongDims.vector, null);
	assert.match(wrongDims.error, /Unexpected embedding dimensions/);
});

test('embedSymbolsWithGeminiBatch orchestrates multi-shard upload, poll, stream-ingest, and cleanup', async () => {
	const dir = makeTempDir();
	const dbPath = path.join(dir, 'test.db');
	const stateDir = path.join(dir, 'batch-state');
	const db = new AppleDocsDB(dbPath);
	seedSymbols(db, 6);

	const provider = new GeminiSemanticSearch(
		'fake-key',
		'models/gemini-embedding-2',
		undefined,
		undefined,
		8,
	);

	const uploadedFiles = new Map();
	const jobCalls = new Map();
	const deletedFiles = [];
	let fileSeq = 0;
	let jobSeq = 0;

	const transport = {
		async uploadJsonlFile(filePath) {
			const name = `files/in-${++fileSeq}`;
			uploadedFiles.set(name, fs.readFileSync(filePath, 'utf8'));
			return { name };
		},
		async createEmbeddingBatch(fileName) {
			const name = `batches/job-${++jobSeq}`;
			jobCalls.set(name, { fileName, polls: 0 });
			return { name, state: 'BATCH_STATE_PENDING' };
		},
		async getBatchJob(jobName) {
			const entry = jobCalls.get(jobName);
			entry.polls++;
			if (entry.polls === 1) {
				return {
					name: jobName,
					state: 'BATCH_STATE_RUNNING',
					done: false,
				};
			}
			return {
				name: jobName,
				state: 'BATCH_STATE_SUCCEEDED',
				done: true,
				responsesFile: `files/out-for-${jobName.replace('/', '_')}`,
			};
		},
		async downloadFileToPath(fileName, destinationPath) {
			const jobName = fileName
				.replace(/^files\/out-for-/, '')
				.replace('_', '/');
			const inputContent = uploadedFiles.get(jobCalls.get(jobName).fileName);
			const outLines = inputContent
				.trim()
				.split('\n')
				.map((line, idx) => {
					const req = JSON.parse(line);
					return JSON.stringify({
						key: req.key,
						response: { embedding: { values: unitVector(8, idx) } },
					});
				});
			fs.writeFileSync(destinationPath, outLines.join('\n') + '\n', 'utf8');
		},
		async deleteFile(fileName) {
			deletedFiles.push(fileName);
		},
	};

	try {
		const res = await embedSymbolsWithGeminiBatch(db, provider, {
			all: true,
			maxItemsPerJob: 2,
			stateDir,
			transport,
			sleep: async () => {},
		});

		assert.strictEqual(res.total, 6);
		assert.strictEqual(res.embedded, 6);
		assert.strictEqual(res.failed, 0);
		assert.strictEqual(res.shardsTotal, 3);
		assert.strictEqual(res.shardsIngested, 3);
		assert.strictEqual(res.shardsFailed, 0);
		assert.strictEqual(db.getSemanticItemCount(), 6);
		assert.strictEqual(db.getStoredEmbeddingModel(), 'gemini-embedding-2');
		assert.strictEqual(db.getMeta('embedding_provider'), 'gemini');
		assert.strictEqual(deletedFiles.length, 3);
		assert.ok(fs.existsSync(res.stateFilePath));
	} finally {
		db.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('embedSymbolsWithGeminiBatch submitOnly + resume never double-submits jobs', async () => {
	const dir = makeTempDir();
	const dbPath = path.join(dir, 'resume.db');
	const stateDir = path.join(dir, 'batch-state');
	const db = new AppleDocsDB(dbPath);
	seedSymbols(db, 4);

	const provider = new GeminiSemanticSearch(
		'fake-key',
		'models/gemini-embedding-2',
		undefined,
		undefined,
		8,
	);

	let uploadCount = 0;
	let submitCount = 0;
	const shardInputs = new Map();

	const transport = {
		async uploadJsonlFile(filePath) {
			uploadCount++;
			const name = `files/in-${uploadCount}`;
			shardInputs.set(name, fs.readFileSync(filePath, 'utf8'));
			return { name };
		},
		async createEmbeddingBatch(fileName) {
			submitCount++;
			const name = `batches/job-${submitCount}`;
			shardInputs.set(name, shardInputs.get(fileName));
			return { name, state: 'BATCH_STATE_PENDING' };
		},
		async getBatchJob(jobName) {
			return {
				name: jobName,
				state: 'BATCH_STATE_SUCCEEDED',
				done: true,
				responsesFile: `files/res-${jobName.replace('/', '_')}`,
			};
		},
		async downloadFileToPath(fileName, destinationPath) {
			const jobName = fileName.replace(/^files\/res-/, '').replace('_', '/');
			const lines = shardInputs
				.get(jobName)
				.trim()
				.split('\n')
				.map((line, i) => {
					const req = JSON.parse(line);
					return JSON.stringify({
						key: req.key,
						response: { embedding: { values: unitVector(8, i) } },
					});
				});
			fs.writeFileSync(destinationPath, lines.join('\n') + '\n', 'utf8');
		},
		async deleteFile() {},
	};

	try {
		const submitRes = await embedSymbolsWithGeminiBatch(db, provider, {
			all: true,
			maxItemsPerJob: 2,
			stateDir,
			submitOnly: true,
			transport,
			sleep: async () => {},
		});
		assert.strictEqual(uploadCount, 2);
		assert.strictEqual(submitCount, 2);
		assert.strictEqual(submitRes.shardsPending, 2);
		assert.strictEqual(submitRes.embedded, 0);
		assert.strictEqual(db.getSemanticItemCount(), 0);

		const resumeRes = await embedSymbolsWithGeminiBatch(db, provider, {
			all: true,
			resume: true,
			stateDir,
			transport,
			sleep: async () => {},
		});
		// Crucially: zero duplicate uploads or job submissions!
		assert.strictEqual(uploadCount, 2);
		assert.strictEqual(submitCount, 2);
		assert.strictEqual(resumeRes.shardsIngested, 2);
		assert.strictEqual(resumeRes.embedded, 4);
		assert.strictEqual(db.getSemanticItemCount(), 4);
	} finally {
		db.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('embedSymbolsWithGeminiBatch refuses incompatible stored model unless force is true', async () => {
	const dir = makeTempDir();
	const dbPath = path.join(dir, 'mismatch.db');
	const db = new AppleDocsDB(dbPath);
	seedSymbols(db, 2);
	db.insertSemanticItem({
		id: 'sym-/documentation/swiftui/symbol0',
		framework: 'SwiftUI',
		title: 'Symbol0',
		kind: 'struct',
		summary: 'Existing vector',
		path: '/documentation/swiftui/symbol0',
		embedding: Float32Array.from(unitVector(8, 0)),
	});
	db.setMeta('embedding_model', 'embeddinggemma-2');

	const provider = new GeminiSemanticSearch(
		'fake-key',
		'models/gemini-embedding-2',
		undefined,
		undefined,
		8,
	);

	const noopTransport = {
		async uploadJsonlFile() {
			throw new Error('should not upload');
		},
		async createEmbeddingBatch() {
			throw new Error('should not submit');
		},
		async getBatchJob() {
			throw new Error('should not poll');
		},
		async downloadFileToPath() {
			throw new Error('should not download');
		},
		async deleteFile() {},
	};

	try {
		await assert.rejects(
			() =>
				embedSymbolsWithGeminiBatch(db, provider, {
					all: true,
					stateDir: path.join(dir, 'state'),
					transport: noopTransport,
				}),
			/Embedding model mismatch/,
		);
	} finally {
		db.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
