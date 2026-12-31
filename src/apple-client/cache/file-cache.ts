import { promises as fs } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FrameworkData, SymbolData, Technology } from '../types/index.js';
import { CacheError } from '../../server/errors.js';
import { logger } from '../../server/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const MAX_FRAMEWORK_NAME_LENGTH = 128;
const MAX_SYMBOL_PATH_LENGTH = 512;
const RESERVED_CACHE_BASENAME = 'technologies';
const RESERVED_CACHE_FILENAME = 'technologies.json';
const FORBIDDEN_CACHE_CHARS_RE = /[\u0000-\u0020\u007f-\u009f\\?#%@]/;

function assertValidCacheKey(
	raw: string,
	label: string,
	options: { allowSlash: boolean; maxLength: number },
): void {
	if (
		typeof raw !== 'string' ||
		raw.length === 0 ||
		raw.length > options.maxLength
	) {
		throw new CacheError(
			`Invalid ${label}: must be a non-empty bounded string`,
		);
	}

	if (FORBIDDEN_CACHE_CHARS_RE.test(raw) || raw.includes('..')) {
		throw new CacheError(`Invalid ${label}: contains forbidden characters`);
	}

	if (!options.allowSlash && raw.includes('/')) {
		throw new CacheError(`Invalid ${label}: path separators are not allowed`);
	}

	const segments = raw.split('/');
	for (const segment of segments) {
		if (!segment || segment.startsWith('.') || segment.endsWith('.')) {
			throw new CacheError(
				`Invalid ${label}: empty or dot-bounded path segments are not allowed`,
			);
		}
	}
}

export class FileCache {
	private readonly docsDir: string;
	private readonly technologiesCachePath: string;

	constructor(baseDir?: string) {
		// Use MCP's own directory structure instead of process.cwd()
		const mcpRoot = join(__dirname, '../../..');
		this.docsDir = resolve(baseDir ?? mcpRoot, '.cache');
		this.technologiesCachePath = join(this.docsDir, RESERVED_CACHE_FILENAME);
	}

	private assertConfinedPath(
		filePath: string,
		allowTechnologies = false,
	): string {
		const rootDir = resolve(this.docsDir);
		const targetPath = resolve(filePath);
		const rel = relative(rootDir, targetPath);

		if (
			!rel ||
			rel.startsWith('..') ||
			isAbsolute(rel) ||
			rel.includes('/') ||
			rel.includes('\\')
		) {
			throw new CacheError(
				`Refusing cache operation outside cache directory: ${filePath}`,
			);
		}

		if (!allowTechnologies && rel.toLowerCase() === RESERVED_CACHE_FILENAME) {
			throw new CacheError(
				`Cache entry collides with reserved ${RESERVED_CACHE_FILENAME}`,
			);
		}

		return targetPath;
	}

	private async safeUnlink(
		filePath: string,
		allowTechnologies = false,
	): Promise<void> {
		const confinedPath = this.assertConfinedPath(filePath, allowTechnologies);
		await fs.unlink(confinedPath).catch(() => {});
	}

	private async atomicWriteJson(
		filePath: string,
		data: unknown,
		allowTechnologies = false,
	): Promise<void> {
		const confinedTarget = this.assertConfinedPath(filePath, allowTechnologies);
		await this.ensureCacheDir();
		const randomSuffix = Math.random().toString(36).slice(2, 8);
		const tmpPath = this.assertConfinedPath(
			`${confinedTarget}.tmp.${process.pid}.${Date.now()}.${randomSuffix}`,
			false,
		);
		try {
			await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
			await fs.rename(tmpPath, confinedTarget);
		} catch (err) {
			await this.safeUnlink(tmpPath).catch(() => {});
			logger.warn(`Failed atomic write to ${confinedTarget}:`, err);
			throw err;
		}
	}

	async loadFramework(
		frameworkName: string,
	): Promise<FrameworkData | undefined> {
		const cachePath = this.getCachePath(frameworkName);
		await this.ensureCacheDir();
		try {
			const raw = await fs.readFile(cachePath, 'utf8');
			return JSON.parse(raw) as FrameworkData;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
				return undefined;
			}

			if (error instanceof SyntaxError) {
				logger.warn(
					`Corrupted framework cache at ${cachePath}. Purging cache file.`,
				);
				await this.safeUnlink(cachePath);
				return undefined;
			}

			logger.warn(
				`Failed reading framework cache for ${frameworkName}:`,
				error,
			);
			return undefined;
		}
	}

	async saveFramework(
		frameworkName: string,
		data: FrameworkData,
	): Promise<void> {
		await this.atomicWriteJson(this.getCachePath(frameworkName), data);
	}

	async loadSymbol(path: string): Promise<SymbolData | undefined> {
		const symbolCachePath = this.getSymbolCachePath(path);
		try {
			const raw = await fs.readFile(symbolCachePath, 'utf8');
			return JSON.parse(raw) as SymbolData;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
				return undefined;
			}

			if (error instanceof SyntaxError) {
				logger.warn(
					`Corrupted symbol cache at ${symbolCachePath}. Purging cache file.`,
				);
				await this.safeUnlink(symbolCachePath);
				return undefined;
			}

			logger.warn(`Failed reading symbol cache for ${path}:`, error);
			return undefined;
		}
	}

	async saveSymbol(path: string, data: SymbolData): Promise<void> {
		const symbolCachePath = this.getSymbolCachePath(path);
		await this.atomicWriteJson(symbolCachePath, data);
	}

	async loadTechnologies(): Promise<Record<string, Technology> | undefined> {
		await this.ensureCacheDir();
		try {
			const data = await fs.readFile(this.technologiesCachePath, 'utf8');
			const parsed = JSON.parse(data) as unknown;

			// Handle different possible formats of the cached data
			if (parsed && typeof parsed === 'object') {
				// First try: data has a 'references' property (new format from API)
				if ('references' in parsed) {
					const wrapper = parsed as { references?: Record<string, Technology> };
					const refs = wrapper.references ?? {};
					// Validate that we got actual technology data
					if (Object.keys(refs).length > 0) {
						return refs;
					}
				}

				// Second try: data is already the references object (legacy format)
				const direct = parsed as Record<string, Technology>;
				if (Object.keys(direct).length > 0) {
					// Check if it looks like technology data (has identifier/title fields)
					const firstValue = Object.values(direct)[0];
					if (
						firstValue &&
						typeof firstValue === 'object' &&
						('identifier' in firstValue || 'title' in firstValue)
					) {
						return direct;
					}
				}
			}

			// If we got here, the cache might be corrupted or empty
			logger.warn(
				'Technologies cache exists but appears invalid, will refetch',
			);
			return undefined;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
				return undefined;
			}

			if (error instanceof SyntaxError) {
				logger.warn(
					`Corrupted technologies cache at ${this.technologiesCachePath}. Purging cache file.`,
				);
				await this.safeUnlink(this.technologiesCachePath, true);
				return undefined;
			}

			logger.warn('Error loading technologies cache:', error);
			return undefined;
		}
	}

	async saveTechnologies(
		technologies: Record<string, Technology>,
	): Promise<void> {
		await this.atomicWriteJson(this.technologiesCachePath, technologies, true);
	}

	private sanitizeFrameworkName(name: string): string {
		return name.replaceAll(/[^\w-]/gi, '_');
	}

	private async ensureCacheDir(): Promise<void> {
		await fs.mkdir(this.docsDir, { recursive: true });
	}

	private getCachePath(frameworkName: string): string {
		assertValidCacheKey(frameworkName, 'framework name', {
			allowSlash: false,
			maxLength: MAX_FRAMEWORK_NAME_LENGTH,
		});
		const safeName = this.sanitizeFrameworkName(frameworkName);
		if (
			!safeName ||
			safeName.startsWith('.') ||
			safeName.endsWith('.') ||
			safeName.toLowerCase() === RESERVED_CACHE_BASENAME
		) {
			throw new CacheError(`Invalid framework cache key: ${frameworkName}`);
		}
		return this.assertConfinedPath(join(this.docsDir, `${safeName}.json`));
	}

	private getSymbolCachePath(symbolPath: string): string {
		assertValidCacheKey(symbolPath, 'symbol path', {
			allowSlash: true,
			maxLength: MAX_SYMBOL_PATH_LENGTH,
		});
		const safePath = symbolPath
			.replaceAll('/', '__')
			.replaceAll(/[^A-Za-z0-9._-]/g, '_');
		if (
			!safePath ||
			safePath.includes('..') ||
			safePath.startsWith('.') ||
			safePath.endsWith('.') ||
			safePath.toLowerCase() === RESERVED_CACHE_BASENAME
		) {
			throw new CacheError(`Invalid symbol cache key: ${symbolPath}`);
		}
		return this.assertConfinedPath(join(this.docsDir, `${safePath}.json`));
	}
}
