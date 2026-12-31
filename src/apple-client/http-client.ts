import axios from 'axios';
import { MemoryCache } from './cache/memory-cache.js';
import { AppleDocsNetworkError, ValidationError } from '../server/errors.js';
import { logger } from '../server/logger.js';

const baseUrl = 'https://developer.apple.com/tutorials/data';
const ALLOWED_ORIGIN = 'https://developer.apple.com';
const ALLOWED_PATH_PREFIX = '/tutorials/data/';
const MAX_DOCC_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REQUEST_PATH_LENGTH = 512;
const FORBIDDEN_PATH_CHARS_RE = /[\u0000-\u0020\u007f-\u009f\\?#%@]/;
const VALID_DOCC_PATH_RE = /^[A-Za-z0-9][A-Za-z0-9/_.-]*$/;
const VALID_SINGLE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const headers = {
	dnt: '1',
	referer: 'https://developer.apple.com/documentation',
	'User-Agent':
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
};

export interface RetryOptions {
	maxRetries?: number;
	initialDelayMs?: number;
	maxDelayMs?: number;
}

/**
 * Strictly allowlist Apple DocC CDN request paths to prevent SSRF, traversal,
 * and query/fragment injection.
 */
export function validateDocCRequestPath(
	reqPath: string,
	requireDocCPrefix = false,
): string {
	if (
		typeof reqPath !== 'string' ||
		reqPath.length === 0 ||
		reqPath.length > MAX_REQUEST_PATH_LENGTH
	) {
		throw new ValidationError(
			'Invalid Apple DocC path: must be a non-empty bounded string',
		);
	}

	if (
		FORBIDDEN_PATH_CHARS_RE.test(reqPath) ||
		reqPath.includes('..') ||
		reqPath.includes('//') ||
		reqPath.startsWith('/') ||
		reqPath.endsWith('/')
	) {
		throw new ValidationError(
			'Invalid Apple DocC path: contains forbidden path or URL characters',
		);
	}

	if (!VALID_DOCC_PATH_RE.test(reqPath)) {
		throw new ValidationError(
			'Invalid Apple DocC path: contains unsupported characters',
		);
	}

	const segments = reqPath.split('/');
	for (const seg of segments) {
		if (!seg || seg.startsWith('.') || seg.endsWith('.')) {
			throw new ValidationError(
				'Invalid Apple DocC path: invalid dot-bounded segment',
			);
		}
	}

	const lower = reqPath.toLowerCase();
	const hasDocCPrefix =
		lower.startsWith('documentation/') || lower.startsWith('tutorials/');

	if (requireDocCPrefix) {
		if (!hasDocCPrefix || segments.length < 2) {
			throw new ValidationError(
				'Invalid Apple DocC path: must target documentation/ or tutorials/',
			);
		}
	} else if (segments.length >= 2) {
		if (!hasDocCPrefix) {
			throw new ValidationError(
				'Invalid Apple DocC path: multi-segment path must target documentation/ or tutorials/',
			);
		}
	} else if (!VALID_SINGLE_SEGMENT_RE.test(reqPath)) {
		throw new ValidationError(
			'Invalid Apple DocC path: single-segment path must be alphanumeric',
		);
	}

	let parsed: URL;
	try {
		parsed = new URL(`${baseUrl}/${reqPath}`);
	} catch {
		throw new ValidationError('Invalid Apple DocC path: malformed URL');
	}

	if (
		parsed.origin !== ALLOWED_ORIGIN ||
		parsed.pathname !== `${ALLOWED_PATH_PREFIX}${reqPath}` ||
		parsed.search !== '' ||
		parsed.hash !== '' ||
		parsed.username !== '' ||
		parsed.password !== ''
	) {
		throw new ValidationError(
			'Invalid Apple DocC path: resolved URL escaped allowed origin or prefix',
		);
	}

	return parsed.toString();
}

export class HttpClient {
	private readonly cache: MemoryCache;

	constructor() {
		this.cache = new MemoryCache();
	}

	async makeRequest<T>(path: string, options: RetryOptions = {}): Promise<T> {
		const url = validateDocCRequestPath(path, false);

		// Simple cache check
		const cached = this.cache.get<T>(url);
		if (cached) {
			return cached;
		}

		const maxRetries = options.maxRetries ?? 2;
		let attempt = 0;
		let delay = options.initialDelayMs ?? 250;

		while (true) {
			try {
				const response = await axios.get<T>(url, {
					headers,
					timeout: 15_000,
					maxRedirects: 0,
					maxContentLength: MAX_DOCC_RESPONSE_BYTES,
					maxBodyLength: MAX_DOCC_RESPONSE_BYTES,
				});

				// Cache the result
				this.cache.set(url, response.data);
				return response.data;
			} catch (error: unknown) {
				attempt++;
				const isAxios = axios.isAxiosError(error);
				const status = isAxios ? error.response?.status : undefined;
				const code = isAxios ? error.code : undefined;
				const message = error instanceof Error ? error.message : String(error);

				// 404 is Not Found - never retry, fast-fail immediately
				if (status === 404) {
					logger.debug(`Documentation not found at ${url} (404)`);
					throw new AppleDocsNetworkError(
						`Documentation not found at ${path}`,
						404,
						false,
						error,
					);
				}

				const isTransient =
					status === 429 ||
					(status !== undefined && status >= 500) ||
					code === 'ECONNRESET' ||
					code === 'ETIMEDOUT' ||
					code === 'ECONNABORTED';

				if (attempt > maxRetries || !isTransient) {
					logger.warn(
						`Failed to fetch ${url} (attempt ${attempt}/${maxRetries + 1}): ${message}`,
					);
					throw new AppleDocsNetworkError(
						`Failed to fetch documentation: ${message}`,
						status,
						isTransient,
						error,
					);
				}

				const jitter = Math.random() * 100;
				logger.warn(
					`Transient error fetching ${url} (${status || code}). Retrying in ${Math.round(delay + jitter)}ms (attempt ${attempt}/${maxRetries + 1})...`,
				);
				await new Promise((resolve) => setTimeout(resolve, delay + jitter));
				delay = Math.min(delay * 2, options.maxDelayMs ?? 2000);
			}
		}
	}

	async getDocumentation<T>(path: string, options?: RetryOptions): Promise<T> {
		const targetPath = path.endsWith('.json') ? path : `${path}.json`;
		validateDocCRequestPath(targetPath, true);
		return this.makeRequest<T>(targetPath, options);
	}

	clearCache(): void {
		this.cache.clear();
	}
}
