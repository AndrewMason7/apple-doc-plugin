import {
	createReadStream,
	createWriteStream,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import axios from 'axios';
import type { AppleDocsDB, SemanticItem } from '../db/database.js';
import { logger } from '../logger.js';
import {
	areEmbeddingModelsCompatible,
	normalizeEmbeddingModelId,
} from './search/embedding-provider.js';
import { withRetry } from './search/retry.js';
import {
	GeminiSemanticSearch,
	NATIVE_EMBEDDING_DIMENSIONS,
} from './search/semantic-search.js';
import {
	buildSymbolEmbeddingText,
	type EmbeddingCandidate,
	selectEmbeddingCandidates,
	semanticIdForSymbol,
} from './symbol-embeddings.js';

const log = logger.child({ module: 'batch-embeddings' });

/**
 * Default per-job token budget kept comfortably below Gemini Tier 1's 500,000
 * enqueued batch token limit for embedding models. Override via
 * `--max-tokens-per-job` on Tier 2 (5M) or Tier 3 (10M) keys.
 */
export const DEFAULT_BATCH_MAX_TOKENS_PER_JOB = 400_000;
export const DEFAULT_BATCH_MAX_ITEMS_PER_JOB = 50_000;
export const DEFAULT_BATCH_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_BATCH_POLL_TIMEOUT_MS = 24 * 60 * 60 * 1000;

const SUCCEEDED_STATES = new Set([
	'BATCH_STATE_SUCCEEDED',
	'JOB_STATE_SUCCEEDED',
]);

const TERMINAL_STATES = new Set([
	'BATCH_STATE_SUCCEEDED',
	'JOB_STATE_SUCCEEDED',
	'BATCH_STATE_FAILED',
	'JOB_STATE_FAILED',
	'BATCH_STATE_CANCELLED',
	'JOB_STATE_CANCELLED',
	'BATCH_STATE_EXPIRED',
	'JOB_STATE_EXPIRED',
]);

export interface BatchShardPartition {
	candidates: EmbeddingCandidate[];
	estimatedTokens: number;
}

export interface BatchJobSnapshot {
	name: string;
	state: string;
	done: boolean;
	responsesFile?: string;
	batchStats?: {
		requestCount?: string;
		successfulRequestCount?: string;
		failedRequestCount?: string;
		pendingRequestCount?: string;
	};
	error?: unknown;
	raw?: unknown;
}

export interface BatchEmbeddingTransport {
	uploadJsonlFile(
		filePath: string,
		displayName: string,
	): Promise<{ name: string; uri?: string }>;
	createEmbeddingBatch(
		fileName: string,
		displayName: string,
	): Promise<{ name: string; state: string; raw?: unknown }>;
	getBatchJob(jobName: string): Promise<BatchJobSnapshot>;
	downloadFileToPath(fileName: string, destinationPath: string): Promise<void>;
	deleteFile(fileName: string): Promise<void>;
}

export type BatchShardStatus =
	| 'PENDING'
	| 'UPLOADED'
	| 'SUBMITTED'
	| 'SUCCEEDED'
	| 'INGESTED'
	| 'FAILED';

export interface BatchShardRecord {
	shardIndex: number;
	totalShards: number;
	itemCount: number;
	estimatedTokens: number;
	inputJsonlPath: string;
	keys: string[];
	uploadedFileName?: string;
	jobName?: string;
	remoteState?: string;
	status: BatchShardStatus;
	responsesFile?: string;
	outputJsonlPath?: string;
	embeddedCount: number;
	failedCount: number;
	error?: string;
	submittedAt?: string;
	completedAt?: string;
}

export interface BatchRunState {
	version: 1;
	model: string;
	dimensions: number;
	dbPath: string;
	all: boolean;
	createdAt: string;
	updatedAt: string;
	shards: BatchShardRecord[];
}

export type BatchProgressEvent =
	| {
			type: 'plan';
			totalCandidates: number;
			pendingCount: number;
			skippedCount: number;
			shardCount: number;
			estimatedTokens: number;
			resumed: boolean;
	  }
	| {
			type: 'shard_uploaded';
			shardIndex: number;
			totalShards: number;
			fileName: string;
			itemCount: number;
			estimatedTokens: number;
	  }
	| {
			type: 'shard_submitted';
			shardIndex: number;
			totalShards: number;
			jobName: string;
			state: string;
	  }
	| {
			type: 'shard_poll';
			shardIndex: number;
			totalShards: number;
			jobName: string;
			state: string;
			batchStats?: BatchJobSnapshot['batchStats'];
	  }
	| {
			type: 'shard_ingested';
			shardIndex: number;
			totalShards: number;
			embedded: number;
			failed: number;
			totalEmbeddedSoFar: number;
	  }
	| {
			type: 'shard_failed';
			shardIndex: number;
			totalShards: number;
			jobName?: string;
			error: string;
	  };

export interface BatchEmbedSymbolsOptions {
	/** Embed every symbol instead of primary types + documented symbols. */
	all?: boolean;
	/** Re-embed symbols that already have a vector (or replace incompatible model). */
	force?: boolean;
	/** Limit number of pending symbols (handy for smoke tests). */
	limit?: number;
	/** Token ceiling per batch job (default 400k, safe under Tier 1 500k cap). */
	maxTokensPerJob?: number;
	/** Item count ceiling per batch job (default 50,000). */
	maxItemsPerJob?: number;
	/** Max batch jobs kept active concurrently (default 1 for Tier 1 safety). */
	concurrency?: number;
	/** Poll cadence in ms (default 15,000). */
	pollIntervalMs?: number;
	/** Max wait time per job in ms (default 24h). */
	pollTimeoutMs?: number;
	/** Directory where JSONL shards & resumable batch-state.json live. */
	stateDir?: string;
	/** Submit batch job(s) and exit without polling/ingesting. */
	submitOnly?: boolean;
	/** Resume an existing batch-state.json without re-submitting live jobs. */
	resume?: boolean;
	/** Keep uploaded input files in Gemini File API after ingestion. */
	keepRemoteFiles?: boolean;
	/** Keep downloaded output JSONL files on disk after ingestion. */
	keepCacheFiles?: boolean;
	/** Custom transport (for unit tests). */
	transport?: BatchEmbeddingTransport;
	/** Custom sleep function (for unit tests). */
	sleep?: (ms: number) => Promise<void>;
	/** Progress event hook for CLI/UI reporting. */
	onEvent?: (event: BatchProgressEvent) => void;
}

export interface BatchEmbedSymbolsResult {
	total: number;
	embedded: number;
	skipped: number;
	failed: number;
	shardsTotal: number;
	shardsIngested: number;
	shardsPending: number;
	shardsFailed: number;
	stateFilePath: string;
	jobNames: string[];
}

export interface ParsedBatchEmbeddingLine {
	key?: string;
	vector: Float32Array | null;
	error?: string;
}

function l2Normalize(values: ArrayLike<number>): Float32Array {
	const out = Float32Array.from(values);
	let sum = 0;
	for (let i = 0; i < out.length; i++) sum += out[i] * out[i];
	const norm = Math.sqrt(sum);
	if (norm > 0) {
		for (let i = 0; i < out.length; i++) out[i] /= norm;
	}
	return out;
}

/**
 * Conservative token estimate for batch shard sizing (~3.5 UTF-8 bytes/token
 * plus framing overhead) so shards never silently breach Tier 1's 500k cap.
 */
export function estimateEmbeddingTokens(text: string): number {
	const bytes = Buffer.byteLength(text, 'utf8');
	return Math.ceil(bytes / 3.5) + 8;
}

function formatCandidateText(
	candidate: EmbeddingCandidate,
	isEmbedding2: boolean,
): string {
	const raw = buildSymbolEmbeddingText(candidate);
	return isEmbedding2
		? GeminiSemanticSearch.prepareDocument(raw, candidate.title)
		: raw.trim();
}

/**
 * Format one JSONL line for Gemini Batch Embeddings (`asyncBatchEmbedContent`).
 *
 * For `gemini-embedding-2`, task instructions belong in the text itself
 * (`title: <title> | text: <content>`) and `taskType` MUST be omitted.
 */
export function buildBatchEmbedRequestLine(
	candidate: EmbeddingCandidate,
	options: {
		modelResource: string;
		dimensions: number;
		isEmbedding2: boolean;
	},
): string {
	const key = semanticIdForSymbol(candidate.id);
	const formattedText = formatCandidateText(candidate, options.isEmbedding2);
	const request: Record<string, unknown> = {
		model: options.modelResource,
		content: { parts: [{ text: formattedText }] },
		outputDimensionality: options.dimensions,
	};

	if (!options.isEmbedding2) {
		request.taskType = 'RETRIEVAL_DOCUMENT';
		if (candidate.title && candidate.title.trim().length > 0) {
			request.title = candidate.title.trim();
		}
	}

	return JSON.stringify({ key, request });
}

/**
 * Partition candidates into deterministic shards respecting both token and item
 * caps. A single unusually large item still lands in its own 1-item shard.
 */
export function partitionCandidatesIntoShards(
	candidates: EmbeddingCandidate[],
	options: {
		maxTokensPerJob?: number;
		maxItemsPerJob?: number;
		isEmbedding2?: boolean;
	} = {},
): BatchShardPartition[] {
	const maxTokens =
		options.maxTokensPerJob && options.maxTokensPerJob > 0
			? Math.floor(options.maxTokensPerJob)
			: DEFAULT_BATCH_MAX_TOKENS_PER_JOB;
	const maxItems =
		options.maxItemsPerJob && options.maxItemsPerJob > 0
			? Math.floor(options.maxItemsPerJob)
			: DEFAULT_BATCH_MAX_ITEMS_PER_JOB;
	const isEmbedding2 = options.isEmbedding2 ?? true;

	const partitions: BatchShardPartition[] = [];
	let current: EmbeddingCandidate[] = [];
	let currentTokens = 0;

	for (const candidate of candidates) {
		const tokens = estimateEmbeddingTokens(
			formatCandidateText(candidate, isEmbedding2),
		);
		const wouldExceedTokens =
			current.length > 0 && currentTokens + tokens > maxTokens;
		const wouldExceedItems = current.length >= maxItems;

		if (wouldExceedTokens || wouldExceedItems) {
			partitions.push({
				candidates: current,
				estimatedTokens: currentTokens,
			});
			current = [];
			currentTokens = 0;
		}

		current.push(candidate);
		currentTokens += tokens;
	}

	if (current.length > 0) {
		partitions.push({
			candidates: current,
			estimatedTokens: currentTokens,
		});
	}

	return partitions;
}

export function normalizeBatchState(raw: unknown): string {
	if (!raw || typeof raw !== 'object') return 'BATCH_STATE_UNSPECIFIED';
	const obj = raw as Record<string, unknown>;
	const metadata = obj.metadata as Record<string, unknown> | undefined;
	const state =
		(typeof metadata?.state === 'string' && metadata.state) ||
		(typeof obj.state === 'string' && obj.state) ||
		'BATCH_STATE_UNSPECIFIED';
	return state;
}

export function isTerminalBatchState(state: string): boolean {
	return TERMINAL_STATES.has(state);
}

export function isSucceededBatchState(state: string): boolean {
	return SUCCEEDED_STATES.has(state);
}

export function extractResponsesFile(raw: unknown): string | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const obj = raw as Record<string, unknown>;
	const response = obj.response as Record<string, unknown> | undefined;
	const responseOutput = response?.output as
		| Record<string, unknown>
		| undefined;
	const metadata = obj.metadata as Record<string, unknown> | undefined;
	const metadataOutput = metadata?.output as
		| Record<string, unknown>
		| undefined;
	const dest = obj.dest as Record<string, unknown> | undefined;

	const candidates = [
		response?.responsesFile,
		responseOutput?.responsesFile,
		metadataOutput?.responsesFile,
		dest?.fileName,
		obj.responsesFile,
	];

	for (const candidate of candidates) {
		if (typeof candidate === 'string' && candidate.trim().length > 0) {
			return candidate.trim();
		}
	}
	return undefined;
}

function formatErrorObject(err: unknown): string {
	if (typeof err === 'string') return err;
	if (err && typeof err === 'object') {
		const rec = err as Record<string, unknown>;
		if (typeof rec.message === 'string' && rec.message.trim()) {
			return rec.code !== undefined
				? `[${rec.code}] ${rec.message}`
				: rec.message;
		}
		try {
			return JSON.stringify(err);
		} catch {
			return String(err);
		}
	}
	return String(err);
}

/**
 * Parse one JSONL response line emitted by Gemini Batch Embeddings.
 * Supports both keyed (`{ key, response: { embedding: { values } } }`) and
 * positional fallback responses when `key` is omitted.
 */
export function parseBatchOutputLine(
	line: string,
	fallbackKey: string | undefined,
	options: { expectedDimensions: number; isEmbedding2: boolean },
): ParsedBatchEmbeddingLine {
	const trimmed = line.trim();
	if (!trimmed) {
		return { key: fallbackKey, vector: null, error: 'Empty output line' };
	}

	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(trimmed) as Record<string, unknown>;
	} catch (err) {
		return {
			key: fallbackKey,
			vector: null,
			error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
		};
	}

	const metadata = parsed.metadata as Record<string, unknown> | undefined;
	const key =
		(typeof parsed.key === 'string' && parsed.key) ||
		(typeof metadata?.key === 'string' && metadata.key) ||
		fallbackKey;

	const lineError = parsed.error ?? parsed.status;
	if (lineError) {
		return { key, vector: null, error: formatErrorObject(lineError) };
	}

	const responseObj = parsed.response as Record<string, unknown> | undefined;
	const embeddingObj = (responseObj?.embedding ?? parsed.embedding) as
		| Record<string, unknown>
		| undefined;
	const values = embeddingObj?.values;

	if (!Array.isArray(values) || values.length !== options.expectedDimensions) {
		const got = Array.isArray(values) ? String(values.length) : 'none';
		return {
			key,
			vector: null,
			error: `Unexpected embedding dimensions: got ${got}, expected ${options.expectedDimensions}`,
		};
	}

	for (let i = 0; i < values.length; i++) {
		if (typeof values[i] !== 'number' || !Number.isFinite(values[i])) {
			return {
				key,
				vector: null,
				error: `Non-finite embedding value at index ${i}`,
			};
		}
	}

	const vector =
		!options.isEmbedding2 &&
		options.expectedDimensions !== NATIVE_EMBEDDING_DIMENSIONS
			? l2Normalize(values as number[])
			: Float32Array.from(values as number[]);

	return { key, vector };
}

function isRetryableHttpError(error: unknown): boolean {
	if (!axios.isAxiosError(error)) return true;
	const status = error.response?.status;
	if (!status) return true;
	return status === 408 || status === 429 || status >= 500;
}

function describeAxiosError(error: unknown): string {
	if (axios.isAxiosError(error)) {
		const status = error.response?.status;
		const data = error.response?.data;
		const apiMessage =
			data &&
			typeof data === 'object' &&
			'error' in data &&
			typeof (data as { error?: { message?: unknown } }).error?.message ===
				'string'
				? (data as { error: { message: string } }).error.message
				: undefined;
		return `HTTP ${status ?? error.code ?? 'network'}${apiMessage ? `: ${apiMessage}` : `: ${error.message}`}`;
	}
	return error instanceof Error ? error.message : String(error);
}

/**
 * Zero-dependency-overhead REST transport for Gemini Files API + Batch
 * Embeddings API using our existing `axios` + `GeminiSemanticSearch` auth
 * (supports both `GEMINI_API_KEY` and Google ADC).
 */
export class GeminiBatchRestClient implements BatchEmbeddingTransport {
	private readonly provider: GeminiSemanticSearch;
	private readonly apiOrigin: string;
	private readonly apiVersion: string;
	private readonly modelResource: string;

	constructor(
		provider: GeminiSemanticSearch,
		options: { apiOrigin?: string; apiVersion?: string } = {},
	) {
		this.provider = provider;
		this.apiOrigin = (
			options.apiOrigin || 'https://generativelanguage.googleapis.com'
		).replace(/\/+$/, '');
		this.apiVersion = options.apiVersion || 'v1beta';
		const rawModel = provider.modelId;
		this.modelResource = rawModel.startsWith('models/')
			? rawModel
			: `models/${rawModel}`;
	}

	private async requireAuthHeaders(): Promise<Record<string, string>> {
		const headers = await this.provider.getAuthHeaders();
		if (!headers) {
			throw new Error(
				'No Gemini authentication available. Set GEMINI_API_KEY or configure Google Application Default Credentials.',
			);
		}
		return headers;
	}

	async uploadJsonlFile(
		filePath: string,
		displayName: string,
	): Promise<{ name: string; uri?: string }> {
		const authHeaders = await this.requireAuthHeaders();
		const numBytes = statSync(filePath).size;
		const mimeType = 'application/jsonl';

		const uploadUrl = await withRetry(
			async () => {
				const startRes = await axios.post(
					`${this.apiOrigin}/upload/${this.apiVersion}/files`,
					{ file: { display_name: displayName } },
					{
						headers: {
							...authHeaders,
							'Content-Type': 'application/json',
							'X-Goog-Upload-Protocol': 'resumable',
							'X-Goog-Upload-Command': 'start',
							'X-Goog-Upload-Header-Content-Length': String(numBytes),
							'X-Goog-Upload-Header-Content-Type': mimeType,
						},
						timeout: 30_000,
					},
				);
				const headerUrl = startRes.headers['x-goog-upload-url'];
				if (typeof headerUrl !== 'string' || !headerUrl.trim()) {
					throw new Error(
						'Gemini Files API did not return x-goog-upload-url header',
					);
				}
				return headerUrl.trim();
			},
			{
				attempts: 5,
				baseDelayMs: 1_500,
				maxDelayMs: 20_000,
				shouldRetry: isRetryableHttpError,
			},
		);

		const uploaded = await withRetry(
			async () => {
				const stream = createReadStream(filePath);
				const res = await axios.post<{
					file?: { name?: string; uri?: string; state?: string };
					name?: string;
					uri?: string;
					state?: string;
				}>(uploadUrl, stream, {
					headers: {
						'Content-Length': String(numBytes),
						'X-Goog-Upload-Offset': '0',
						'X-Goog-Upload-Command': 'upload, finalize',
					},
					maxBodyLength: Infinity,
					maxContentLength: Infinity,
					timeout: 300_000,
				});
				return res.data?.file ?? res.data;
			},
			{
				attempts: 4,
				baseDelayMs: 2_000,
				maxDelayMs: 30_000,
				shouldRetry: isRetryableHttpError,
			},
		);

		const name = uploaded?.name;
		if (!name || typeof name !== 'string') {
			throw new Error('Gemini Files API upload response missing file name');
		}

		// Wait briefly if the uploaded file enters PROCESSING before ACTIVE.
		let state = uploaded.state;
		const deadline = Date.now() + 120_000;
		while (state === 'PROCESSING' && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 2_000));
			const cleanName = name.replace(/^\/+/, '');
			const metaRes = await axios.get<{ state?: string }>(
				`${this.apiOrigin}/${this.apiVersion}/${cleanName}`,
				{ headers: authHeaders, timeout: 15_000 },
			);
			state = metaRes.data?.state;
		}
		if (state === 'FAILED') {
			throw new Error(`Uploaded Gemini file ${name} entered FAILED state`);
		}

		return { name, uri: uploaded.uri };
	}

	async createEmbeddingBatch(
		fileName: string,
		displayName: string,
	): Promise<{ name: string; state: string; raw?: unknown }> {
		const authHeaders = await this.requireAuthHeaders();
		const url = `${this.apiOrigin}/${this.apiVersion}/${this.modelResource}:asyncBatchEmbedContent`;

		const data = await withRetry(
			async () => {
				const res = await axios.post<Record<string, unknown>>(
					url,
					{
						batch: {
							model: this.modelResource,
							displayName,
							inputConfig: { fileName },
						},
					},
					{
						headers: {
							...authHeaders,
							'Content-Type': 'application/json',
						},
						timeout: 60_000,
					},
				);
				return res.data;
			},
			{
				attempts: 6,
				baseDelayMs: 5_000,
				maxDelayMs: 60_000,
				shouldRetry: isRetryableHttpError,
				onRetry: (attempt, err, delayMs) => {
					log.warn(
						`createEmbeddingBatch retry ${attempt}/6 after ${describeAxiosError(err)} (waiting ${delayMs}ms)`,
					);
				},
			},
		);

		const name = typeof data?.name === 'string' ? data.name : '';
		if (!name) {
			throw new Error(
				`asyncBatchEmbedContent response missing operation name: ${JSON.stringify(data).slice(0, 300)}`,
			);
		}
		return {
			name,
			state: normalizeBatchState(data),
			raw: data,
		};
	}

	async getBatchJob(jobName: string): Promise<BatchJobSnapshot> {
		const authHeaders = await this.requireAuthHeaders();
		const cleanName = jobName.replace(/^\/+/, '');
		const url = `${this.apiOrigin}/${this.apiVersion}/${cleanName}`;

		const data = await withRetry(
			async () => {
				const res = await axios.get<Record<string, unknown>>(url, {
					headers: authHeaders,
					timeout: 30_000,
				});
				return res.data;
			},
			{
				attempts: 5,
				baseDelayMs: 2_000,
				maxDelayMs: 30_000,
				shouldRetry: isRetryableHttpError,
			},
		);

		const metadata = data?.metadata as Record<string, unknown> | undefined;
		const batchStats = metadata?.batchStats as
			| BatchJobSnapshot['batchStats']
			| undefined;

		return {
			name: (typeof data?.name === 'string' && data.name) || jobName,
			state: normalizeBatchState(data),
			done: Boolean(data?.done),
			responsesFile: extractResponsesFile(data),
			batchStats,
			error: data?.error,
			raw: data,
		};
	}

	async downloadFileToPath(
		fileName: string,
		destinationPath: string,
	): Promise<void> {
		const authHeaders = await this.requireAuthHeaders();
		const cleanName = fileName.replace(/^\/+/, '');
		const url = `${this.apiOrigin}/download/${this.apiVersion}/${cleanName}:download?alt=media`;

		mkdirSync(dirname(destinationPath), { recursive: true });
		const tempPath = `${destinationPath}.${process.pid}.${Date.now()}.part`;

		await withRetry(
			async () => {
				try {
					const res = await axios.get(url, {
						headers: authHeaders,
						responseType: 'stream',
						timeout: 600_000,
						maxContentLength: Infinity,
						maxBodyLength: Infinity,
					});
					await pipeline(res.data, createWriteStream(tempPath));
					renameSync(tempPath, destinationPath);
				} catch (err) {
					try {
						if (existsSync(tempPath)) rmSync(tempPath, { force: true });
					} catch {}
					throw err;
				}
			},
			{
				attempts: 4,
				baseDelayMs: 2_000,
				maxDelayMs: 30_000,
				shouldRetry: isRetryableHttpError,
			},
		);
	}

	async deleteFile(fileName: string): Promise<void> {
		const authHeaders = await this.provider.getAuthHeaders();
		if (!authHeaders) return;
		const cleanName = fileName.replace(/^\/+/, '');
		try {
			await axios.delete(`${this.apiOrigin}/${this.apiVersion}/${cleanName}`, {
				headers: authHeaders,
				timeout: 15_000,
			});
		} catch (err) {
			log.debug(
				`Best-effort remote file delete failed for ${fileName}: ${describeAxiosError(err)}`,
			);
		}
	}
}

function writeJsonAtomic(filePath: string, value: unknown): void {
	mkdirSync(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
	renameSync(tmp, filePath);
}

async function writeShardJsonl(
	filePath: string,
	candidates: EmbeddingCandidate[],
	options: { modelResource: string; dimensions: number; isEmbedding2: boolean },
): Promise<void> {
	mkdirSync(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	const stream = createWriteStream(tmp, { encoding: 'utf8' });

	await new Promise<void>((resolve, reject) => {
		stream.on('error', reject);
		stream.on('finish', resolve);

		(async () => {
			for (const candidate of candidates) {
				const line = buildBatchEmbedRequestLine(candidate, options) + '\n';
				if (!stream.write(line)) {
					await new Promise<void>((r) => stream.once('drain', r));
				}
			}
			stream.end();
		})().catch(reject);
	});

	renameSync(tmp, filePath);
}

async function ingestShardOutputJsonl(
	db: AppleDocsDB,
	outputJsonlPath: string,
	shard: BatchShardRecord,
	candidateByKey: Map<string, EmbeddingCandidate>,
	options: {
		expectedDimensions: number;
		isEmbedding2: boolean;
		modelId: string;
		providerId: string;
	},
): Promise<{ embedded: number; failed: number }> {
	const rl = createInterface({
		input: createReadStream(outputJsonlPath, { encoding: 'utf8' }),
		crlfDelay: Infinity,
	});

	let lineIndex = 0;
	let embedded = 0;
	let failed = 0;
	let batch: SemanticItem[] = [];
	const COMMIT_BATCH_SIZE = 500;

	const flush = (): void => {
		if (batch.length === 0) return;
		db.insertSemanticItems(batch);
		batch = [];
	};

	for await (const rawLine of rl) {
		if (!rawLine.trim()) continue;
		const fallbackKey = shard.keys[lineIndex];
		lineIndex++;

		const parsed = parseBatchOutputLine(rawLine, fallbackKey, {
			expectedDimensions: options.expectedDimensions,
			isEmbedding2: options.isEmbedding2,
		});

		if (!parsed.vector || !parsed.key) {
			failed++;
			log.warn(
				`Shard ${shard.shardIndex + 1} line ${lineIndex} (${parsed.key ?? 'unknown'}): ${parsed.error ?? 'missing vector'}`,
			);
			continue;
		}

		const candidate = candidateByKey.get(parsed.key);
		if (!candidate) {
			failed++;
			log.warn(
				`Shard ${shard.shardIndex + 1} key "${parsed.key}" not found in local symbol catalog`,
			);
			continue;
		}

		batch.push({
			id: parsed.key,
			framework: candidate.framework,
			title: candidate.title,
			kind: candidate.kind,
			summary: candidate.abstract || candidate.title,
			path: candidate.path,
			embedding: parsed.vector,
		});
		embedded++;

		if (batch.length >= COMMIT_BATCH_SIZE) {
			flush();
		}
	}

	flush();

	if (embedded > 0) {
		if (options.modelId && options.modelId !== 'none') {
			db.setMeta('embedding_model', options.modelId);
		}
		db.setMeta('embedding_provider', options.providerId);
		db.setMeta('embedded_at', new Date().toISOString());
		db.setMeta('semantic_item_count', String(db.getSemanticItemCount()));
	}

	return { embedded, failed };
}

/**
 * Embed symbols via the Gemini Batch API (`asyncBatchEmbedContent`), chunking
 * cleanly into Tier-1-safe token shards with atomic resumable state on disk
 * and streaming SQLite ingestion.
 */
export async function embedSymbolsWithGeminiBatch(
	db: AppleDocsDB,
	provider: GeminiSemanticSearch,
	options: BatchEmbedSymbolsOptions = {},
): Promise<BatchEmbedSymbolsResult> {
	if (!options.transport && !provider.isAvailable()) {
		throw new Error(
			'No Gemini authentication available. Set GEMINI_API_KEY in .env or configure Google ADC.',
		);
	}
	if (provider.dimensions <= 0) {
		throw new Error(
			`Embedding provider "${provider.id}" reports ${provider.dimensions} dimensions; refusing to write unusable vectors.`,
		);
	}

	const stateDir =
		options.stateDir || join(process.cwd(), '.cache/gemini-batch');
	const stateFilePath = join(stateDir, 'batch-state.json');
	const sleep =
		options.sleep ||
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const pollIntervalMs =
		options.pollIntervalMs ?? DEFAULT_BATCH_POLL_INTERVAL_MS;
	const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_BATCH_POLL_TIMEOUT_MS;
	const concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
	const isEmbedding2 = provider.isEmbedding2();
	const modelId = provider.modelId;
	const modelResource = modelId.startsWith('models/')
		? modelId
		: `models/${modelId}`;
	const dimensions = provider.dimensions;

	const transport: BatchEmbeddingTransport =
		options.transport ?? new GeminiBatchRestClient(provider);

	// Check whether we can resume an existing unfinished run in stateDir.
	let state: BatchRunState | null = null;
	let resumed = false;
	if (options.resume && existsSync(stateFilePath)) {
		const loaded = JSON.parse(
			readFileSync(stateFilePath, 'utf8'),
		) as BatchRunState;
		if (
			loaded.version === 1 &&
			loaded.model === modelId &&
			loaded.dimensions === dimensions &&
			Array.isArray(loaded.shards)
		) {
			state = loaded;
			resumed = true;
		} else {
			throw new Error(
				`Cannot resume ${stateFilePath}: saved run targets ${loaded.model} (${loaded.dimensions}-d), while current provider targets ${modelId} (${dimensions}-d).`,
			);
		}
	}

	// Model provenance check (only clear on a fresh forced run, never mid-resume).
	if (!resumed) {
		const existingCount = db.getSemanticItemCount();
		const storedModel = db.getStoredEmbeddingModel();
		const unprovenancedNonGemini =
			existingCount > 0 &&
			!storedModel &&
			Boolean(modelId) &&
			normalizeEmbeddingModelId(modelId) !== 'gemini-embedding-2';
		if (
			(existingCount > 0 &&
				!areEmbeddingModelsCompatible(storedModel, modelId)) ||
			unprovenancedNonGemini
		) {
			if (!options.force) {
				throw new Error(
					`Embedding model mismatch: database contains ${existingCount} vector(s) built with "${storedModel ?? 'unprovenanced'}", while active provider uses "${modelId}". Re-run with --force to replace existing vectors cleanly.`,
				);
			}
			db.clearSemanticItems();
		}
	}

	const allCandidates = selectEmbeddingCandidates(db, {
		all: resumed ? state!.all : options.all,
	});
	const candidateByKey = new Map<string, EmbeddingCandidate>();
	for (const candidate of allCandidates) {
		candidateByKey.set(semanticIdForSymbol(candidate.id), candidate);
	}

	let skipped = 0;

	if (!state) {
		const existingIds = db.getSemanticItemIds();
		let pending = options.force
			? [...allCandidates]
			: allCandidates.filter(
					(candidate) => !existingIds.has(semanticIdForSymbol(candidate.id)),
				);
		skipped = options.force ? 0 : allCandidates.length - pending.length;

		if (typeof options.limit === 'number' && options.limit > 0) {
			pending = pending.slice(0, options.limit);
		}

		const partitions = partitionCandidatesIntoShards(pending, {
			maxTokensPerJob: options.maxTokensPerJob,
			maxItemsPerJob: options.maxItemsPerJob,
			isEmbedding2,
		});

		const nowIso = new Date().toISOString();
		mkdirSync(stateDir, { recursive: true });

		const shards: BatchShardRecord[] = [];
		for (let i = 0; i < partitions.length; i++) {
			const part = partitions[i];
			const shardId = String(i + 1).padStart(2, '0');
			const inputJsonlPath = join(stateDir, `input-shard-${shardId}.jsonl`);
			await writeShardJsonl(inputJsonlPath, part.candidates, {
				modelResource,
				dimensions,
				isEmbedding2,
			});
			shards.push({
				shardIndex: i,
				totalShards: partitions.length,
				itemCount: part.candidates.length,
				estimatedTokens: part.estimatedTokens,
				inputJsonlPath,
				keys: part.candidates.map((c) => semanticIdForSymbol(c.id)),
				status: 'PENDING',
				embeddedCount: 0,
				failedCount: 0,
			});
		}

		state = {
			version: 1,
			model: modelId,
			dimensions,
			dbPath: db.dbPath,
			all: Boolean(options.all),
			createdAt: nowIso,
			updatedAt: nowIso,
			shards,
		};
		writeJsonAtomic(stateFilePath, state);
	} else {
		// On resume, compute skipped as candidates outside this run's shard keys.
		const runKeys = new Set<string>();
		for (const shard of state.shards) {
			for (const k of shard.keys) runKeys.add(k);
		}
		skipped = Math.max(0, allCandidates.length - runKeys.size);
	}

	const persistState = (): void => {
		state!.updatedAt = new Date().toISOString();
		writeJsonAtomic(stateFilePath, state!);
	};

	const totalPendingItems = state.shards.reduce(
		(acc, s) => acc + s.itemCount,
		0,
	);
	const totalEstTokens = state.shards.reduce(
		(acc, s) => acc + s.estimatedTokens,
		0,
	);

	options.onEvent?.({
		type: 'plan',
		totalCandidates: allCandidates.length,
		pendingCount: totalPendingItems,
		skippedCount: skipped,
		shardCount: state.shards.length,
		estimatedTokens: totalEstTokens,
		resumed,
	});

	if (state.shards.length === 0) {
		return {
			total: allCandidates.length,
			embedded: 0,
			skipped,
			failed: 0,
			shardsTotal: 0,
			shardsIngested: 0,
			shardsPending: 0,
			shardsFailed: 0,
			stateFilePath,
			jobNames: [],
		};
	}

	let totalEmbeddedSoFar = state.shards.reduce(
		(acc, s) => acc + (s.status === 'INGESTED' ? s.embeddedCount : 0),
		0,
	);

	const processShard = async (shard: BatchShardRecord): Promise<void> => {
		if (shard.status === 'INGESTED') return;

		// Re-queue previously failed shards when explicitly resuming.
		if (shard.status === 'FAILED') {
			shard.status = 'PENDING';
			shard.uploadedFileName = undefined;
			shard.jobName = undefined;
			shard.responsesFile = undefined;
			shard.error = undefined;
			persistState();
		}

		const displayName = `apple-docs-${dimensions}d-shard-${String(shard.shardIndex + 1).padStart(2, '0')}-of-${String(shard.totalShards).padStart(2, '0')}`;

		// 1. Upload JSONL shard if needed.
		if (!shard.uploadedFileName && !shard.jobName) {
			const uploaded = await transport.uploadJsonlFile(
				shard.inputJsonlPath,
				displayName,
			);
			shard.uploadedFileName = uploaded.name;
			shard.status = 'UPLOADED';
			persistState();
			options.onEvent?.({
				type: 'shard_uploaded',
				shardIndex: shard.shardIndex,
				totalShards: shard.totalShards,
				fileName: uploaded.name,
				itemCount: shard.itemCount,
				estimatedTokens: shard.estimatedTokens,
			});
		}

		// 2. Create Batch Embedding job if needed.
		if (!shard.jobName) {
			const created = await transport.createEmbeddingBatch(
				shard.uploadedFileName!,
				displayName,
			);
			shard.jobName = created.name;
			shard.remoteState = created.state;
			shard.status = 'SUBMITTED';
			shard.submittedAt = new Date().toISOString();
			persistState();
			options.onEvent?.({
				type: 'shard_submitted',
				shardIndex: shard.shardIndex,
				totalShards: shard.totalShards,
				jobName: created.name,
				state: created.state,
			});
		}

		if (options.submitOnly) return;

		// 3. Poll until terminal state (unless already SUCCEEDED with responsesFile).
		if (shard.status !== 'SUCCEEDED' || !shard.responsesFile) {
			const deadline = Date.now() + pollTimeoutMs;
			while (true) {
				const snapshot = await transport.getBatchJob(shard.jobName!);
				shard.remoteState = snapshot.state;
				if (snapshot.responsesFile) {
					shard.responsesFile = snapshot.responsesFile;
				}
				persistState();

				options.onEvent?.({
					type: 'shard_poll',
					shardIndex: shard.shardIndex,
					totalShards: shard.totalShards,
					jobName: shard.jobName!,
					state: snapshot.state,
					batchStats: snapshot.batchStats,
				});

				if (isSucceededBatchState(snapshot.state)) {
					if (!snapshot.responsesFile) {
						throw new Error(
							`Batch job ${shard.jobName} succeeded but did not return a responsesFile`,
						);
					}
					shard.responsesFile = snapshot.responsesFile;
					shard.status = 'SUCCEEDED';
					shard.completedAt = new Date().toISOString();
					persistState();
					break;
				}

				if (isTerminalBatchState(snapshot.state)) {
					const errDetail = snapshot.error
						? formatErrorObject(snapshot.error)
						: `Batch job ended in state ${snapshot.state}`;
					shard.status = 'FAILED';
					shard.error = errDetail;
					persistState();
					options.onEvent?.({
						type: 'shard_failed',
						shardIndex: shard.shardIndex,
						totalShards: shard.totalShards,
						jobName: shard.jobName,
						error: errDetail,
					});
					return;
				}

				if (Date.now() >= deadline) {
					const timeoutMsg = `Timed out polling batch job ${shard.jobName} after ${pollTimeoutMs}ms (last state: ${snapshot.state})`;
					shard.status = 'FAILED';
					shard.error = timeoutMsg;
					persistState();
					options.onEvent?.({
						type: 'shard_failed',
						shardIndex: shard.shardIndex,
						totalShards: shard.totalShards,
						jobName: shard.jobName,
						error: timeoutMsg,
					});
					return;
				}

				await sleep(pollIntervalMs);
			}
		}

		// 4. Download output JSONL and stream-ingest into SQLite.
		const outputJsonlPath = join(
			stateDir,
			`output-shard-${String(shard.shardIndex + 1).padStart(2, '0')}.jsonl`,
		);
		if (!existsSync(outputJsonlPath)) {
			await transport.downloadFileToPath(shard.responsesFile!, outputJsonlPath);
		}
		shard.outputJsonlPath = outputJsonlPath;
		persistState();

		const { embedded, failed } = await ingestShardOutputJsonl(
			db,
			outputJsonlPath,
			shard,
			candidateByKey,
			{
				expectedDimensions: dimensions,
				isEmbedding2,
				modelId,
				providerId: provider.id,
			},
		);

		shard.embeddedCount = embedded;
		shard.failedCount = failed;
		shard.status = 'INGESTED';
		shard.completedAt = new Date().toISOString();
		totalEmbeddedSoFar += embedded;
		persistState();

		options.onEvent?.({
			type: 'shard_ingested',
			shardIndex: shard.shardIndex,
			totalShards: shard.totalShards,
			embedded,
			failed,
			totalEmbeddedSoFar,
		});

		// 5. Best-effort cleanup of bulky temporary output & remote input files.
		if (!options.keepCacheFiles && existsSync(outputJsonlPath)) {
			try {
				rmSync(outputJsonlPath, { force: true });
			} catch {}
		}
		if (!options.keepRemoteFiles && shard.uploadedFileName) {
			await transport.deleteFile(shard.uploadedFileName);
		}
	};

	// Execute shards with bounded concurrency.
	let cursor = 0;
	const workQueue = state.shards;
	const workerCount = Math.min(concurrency, workQueue.length);

	await Promise.all(
		Array.from({ length: workerCount }, async () => {
			while (cursor < workQueue.length) {
				const shard = workQueue[cursor++];
				try {
					await processShard(shard);
				} catch (err) {
					const errMsg = describeAxiosError(err);
					shard.status = 'FAILED';
					shard.error = errMsg;
					persistState();
					options.onEvent?.({
						type: 'shard_failed',
						shardIndex: shard.shardIndex,
						totalShards: shard.totalShards,
						jobName: shard.jobName,
						error: errMsg,
					});
				}
			}
		}),
	);

	const embedded = state.shards.reduce((acc, s) => acc + s.embeddedCount, 0);
	const failed = state.shards.reduce((acc, s) => acc + s.failedCount, 0);
	const shardsIngested = state.shards.filter(
		(s) => s.status === 'INGESTED',
	).length;
	const shardsFailed = state.shards.filter((s) => s.status === 'FAILED').length;
	const shardsPending = state.shards.length - shardsIngested - shardsFailed;
	const jobNames = state.shards
		.map((s) => s.jobName)
		.filter((n): n is string => Boolean(n));

	return {
		total: allCandidates.length,
		embedded,
		skipped,
		failed,
		shardsTotal: state.shards.length,
		shardsIngested,
		shardsPending,
		shardsFailed,
		stateFilePath,
		jobNames,
	};
}
