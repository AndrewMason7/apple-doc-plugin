import { AppleDocsDB, DbSymbol } from '../../db/database.js';
import { semanticSymbolId } from '../symbol-embeddings.js';
import {
	DEFAULT_EMBEDDING_DIMENSIONS,
	GeminiSemanticSearch,
	SemanticMatch,
} from './semantic-search.js';
import {
	areEmbeddingModelsCompatible,
	type EmbeddingProvider,
} from './embedding-provider.js';

/**
 * Pick the cosine floor for a provider. Each embedding model has its own score
 * distribution, so a floor tuned against one model quietly admits noise when
 * swapped for another.
 */
export const resolveMinSimilarity = (
	provider: EmbeddingProvider,
	preferSemantic: boolean,
): number => {
	if (preferSemantic) {
		return provider.minSimilarityPreferred ?? 0.55;
	}
	return provider.minSimilarity ?? 0.65;
};
import { resolveEmbeddingProvider } from './provider-factory.js';
import { expandQuery, type QueryExpansionResult } from './query-expansion.js';
import { logger } from '../../logger.js';

const log = logger.child({ module: 'hybrid-search' });

export interface SearchOptions {
	framework?: string;
	limit?: number;
	preferSemantic?: boolean;
	lexicalOnly?: boolean;
	minSemanticItems?: number;
	expandQuery?: boolean;
}

export interface SearchResultItem extends DbSymbol {
	score: number;
	source: 'fts' | 'semantic' | 'hybrid';
	mediaUrl?: string;
	mediaType?: string;
}

export interface HybridSearchEngineOptions {
	apiKey?: string | null;
	modelName?: string;
	baseUrl?: string;
	googleAuth?: any;
	expectedDimensions?: number;
	minSemanticItems?: number;
	embeddingProvider?: EmbeddingProvider;
	/** Block ambient Google ADC; only an explicit/env key may authenticate. */
	disableAdc?: boolean;
}

export class HybridSearchEngine {
	public readonly embeddingProvider: EmbeddingProvider;
	public readonly semanticSearch: GeminiSemanticSearch;
	public readonly minSemanticItems: number;
	/**
	 * Width pairs already reported. The comparison is a corpus-level fact, so a
	 * stale 3072-d corpus must cost one line per process, not one line per
	 * stored row (19,473 rows used to mean 19,473 stderr lines per query).
	 */
	private readonly reportedWidthMismatches = new Set<string>();
	private readonly reportedModelMismatches = new Set<string>();

	hasSemanticAuth(): boolean {
		return this.embeddingProvider.isAvailable();
	}

	isCircuitOpen(): boolean {
		if (
			'isCircuitOpen' in this.embeddingProvider &&
			typeof (this.embeddingProvider as any).isCircuitOpen === 'function'
		) {
			return (this.embeddingProvider as any).isCircuitOpen();
		}
		return this.semanticSearch.isCircuitOpen();
	}

	constructor(
		private readonly db: AppleDocsDB,
		options: HybridSearchEngineOptions = {},
	) {
		if (options.embeddingProvider) {
			this.embeddingProvider = options.embeddingProvider;
			this.semanticSearch =
				options.embeddingProvider instanceof GeminiSemanticSearch
					? options.embeddingProvider
					: new GeminiSemanticSearch(
							options.apiKey,
							options.modelName,
							options.baseUrl,
							options.googleAuth,
							options.expectedDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
						);
		} else if (
			options.apiKey !== undefined ||
			options.googleAuth !== undefined ||
			options.baseUrl !== undefined ||
			options.modelName !== undefined
		) {
			this.semanticSearch = new GeminiSemanticSearch(
				options.apiKey,
				options.modelName,
				options.baseUrl,
				options.googleAuth,
				options.expectedDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
			);
			this.embeddingProvider = this.semanticSearch;
		} else {
			this.embeddingProvider = resolveEmbeddingProvider({
				disableAdc: options.disableAdc,
			});
			this.semanticSearch =
				this.embeddingProvider instanceof GeminiSemanticSearch
					? this.embeddingProvider
					: new GeminiSemanticSearch(
							options.apiKey,
							options.modelName,
							options.baseUrl,
							options.googleAuth,
							options.expectedDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
						);
		}
		this.minSemanticItems = options.minSemanticItems ?? 100;
	}

	/**
	 * Report an unusable vector width exactly once per width pair, with both
	 * ways out. Returns nothing: the caller skips the semantic pass.
	 */
	private reportWidthMismatch(
		storedWidth: number,
		queryWidth: number,
		mismatchedItems: number,
	): void {
		const key = `${storedWidth}->${queryWidth}`;
		if (this.reportedWidthMismatches.has(key)) return;
		this.reportedWidthMismatches.add(key);
		const warningMsg =
			`Warning: semantic vector dimension mismatch — ${mismatchedItems} stored vector(s) are ${storedWidth}-d but the query embedding is ${queryWidth}-d, so cosine scores are undefined. ` +
			`set APPLE_DOCS_EMBEDDING_DIMENSIONS=${storedWidth} to keep your existing vectors, or run npm run embed-index -- --force to re-embed at ${queryWidth}. ` +
			'Skipping the semantic pass; results stay lexical until one of those is done.';
		log.warn(warningMsg);
	}

	private reportModelMismatch(storedModel: string, queryModel: string): void {
		const key = `${storedModel}->${queryModel}`;
		if (this.reportedModelMismatches.has(key)) return;
		this.reportedModelMismatches.add(key);
		const warningMsg =
			`Warning: semantic embedding model mismatch — stored vectors were built with "${storedModel}" while the active query provider uses "${queryModel}", so cross-space cosine scores are invalid. ` +
			'Switch APPLE_DOCS_EMBEDDING_PROVIDER to match the stored corpus, or run npm run embed-index -- --force to re-embed. Skipping the semantic pass; results stay lexical.';
		log.warn(warningMsg);
	}

	searchSemanticWithVector(
		queryVec: Float32Array,
		framework?: string,
		limit = 10,
		minSimilarity = 0.65,
	): SemanticMatch[] {
		this.db.assertNotReplaced();

		let queryNormSq = 0.0;
		for (let i = 0; i < queryVec.length; i++) {
			queryNormSq += queryVec[i] * queryVec[i];
		}
		const queryNorm = Math.sqrt(queryNormSq);
		if (queryNorm === 0) return [];

		// Check stored vector width cheaply (single-row read) before touching
		// either sqlite-vec or the full in-memory vector cache.
		const hasWidthProbe = typeof this.db.getStoredVectorWidth === 'function';
		const storedWidth = hasWidthProbe
			? this.db.getStoredVectorWidth()
			: queryVec.length;

		if (hasWidthProbe && storedWidth === null) {
			return [];
		}

		if (
			storedWidth !== null &&
			storedWidth > 0 &&
			storedWidth !== queryVec.length
		) {
			const hasMatchingWidth =
				typeof this.db.hasVectorsOfWidth === 'function'
					? this.db.hasVectorsOfWidth(queryVec.length)
					: true;
			if (!hasMatchingWidth) {
				const mismatchedCount =
					typeof this.db.getSemanticItemCount === 'function'
						? this.db.getSemanticItemCount()
						: 1;
				this.reportWidthMismatch(
					storedWidth,
					queryVec.length,
					Math.max(1, mismatchedCount),
				);
				return [];
			}
		}

		// Native sqlite-vec ANN fast path: execute BEFORE ever calling
		// getSemanticItems() so a 118k-vector corpus never loads 346 MB of BLOBs
		// (+955 MB RSS) into JS heap only to discard them.
		if (
			this.db.isVecAccelerated() &&
			queryVec.length === 768 &&
			storedWidth === 768
		) {
			const observedMismatch =
				typeof this.db.getObservedWidthMismatch === 'function'
					? this.db.getObservedWidthMismatch(queryVec.length)
					: null;
			if (observedMismatch) {
				this.reportWidthMismatch(
					observedMismatch.storedWidth,
					queryVec.length,
					observedMismatch.count,
				);
			}

			const fetchLimit = framework ? Math.max(limit * 20, 200) : limit * 2;
			const nativeMatches = this.db.queryVectorNearest(
				queryVec,
				fetchLimit,
				framework,
			);
			if (nativeMatches.length > 0) {
				const filtered = nativeMatches
					.filter((m) => m.similarity >= minSimilarity)
					.sort((a, b) => b.similarity - a.similarity)
					.slice(0, limit)
					.map((m) => ({ ...m, id: semanticSymbolId(m.id) }));
				if (filtered.length >= limit || !framework) {
					return filtered;
				}
			}
		}

		// Fallback: in-memory cosine scan when native sqlite-vec is unavailable,
		// non-768 vectors are queried, or a framework-filtered ANN query under-filled.
		const items = this.db.getSemanticItems(framework);
		const matches: SemanticMatch[] = [];

		// Compare widths once, before any cosine work. A partial mismatch is
		// still worth one line; a total mismatch means the pass cannot produce a
		// single match, so skip it instead of scanning the corpus for nothing.
		const widths = new Map<number, number>();
		for (const item of items) {
			const width = item.embedding.length;
			widths.set(width, (widths.get(width) ?? 0) + 1);
		}
		const comparableCount = widths.get(queryVec.length) ?? 0;
		const mismatchedCount = items.length - comparableCount;
		if (mismatchedCount > 0) {
			const mismatchWidth = Math.max(
				...[...widths.keys()].filter((width) => width !== queryVec.length),
			);
			this.reportWidthMismatch(mismatchWidth, queryVec.length, mismatchedCount);
		}
		if (comparableCount === 0) return [];

		for (const item of items) {
			if (item.embedding.length !== queryVec.length) continue;

			let itemNorm = item.norm;
			if (itemNorm === undefined) {
				let normSq = 0.0;
				for (let i = 0; i < item.embedding.length; i++) {
					normSq += item.embedding[i] * item.embedding[i];
				}
				itemNorm = Math.sqrt(normSq);
			}

			const similarity = this.semanticSearch.cosineSimilarityWithNorm(
				queryVec,
				queryNorm,
				item.embedding,
				itemNorm,
			);
			if (similarity >= minSimilarity) {
				matches.push({
					id: semanticSymbolId(item.id),
					framework: item.framework,
					title: item.title,
					kind: item.kind,
					summary: item.summary,
					path: item.path,
					mediaUrl: item.mediaUrl,
					mediaType: item.mediaType,
					similarity,
				});
			}
		}

		return matches.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
	}

	async search(
		query: string,
		options: SearchOptions = {},
	): Promise<SearchResultItem[]> {
		this.db.assertNotReplaced();
		const limit = options.limit || 20;
		// `search_symbols` is sold as precise lexical search: idiom expansion
		// injects mapped symbols the caller never typed ("chat room layout" used
		// to pull in SwiftData via the Room idiom), so it must stay out of that
		// path. `semantic_search` keeps it — that is the whole point of a
		// natural-language tool.
		const shouldExpand = options.expandQuery !== false && !options.lexicalOnly;
		const expansion: QueryExpansionResult = shouldExpand
			? expandQuery(query)
			: {
					originalQuery: query,
					matchedIdioms: [],
					mappedSymbols: [],
					expandedTerms: [],
					expandedFtsQuery: query,
					semanticSearchQuery: query,
					hasExpansion: false,
				};

		const ftsResults = this.db.queryFTS(query, options.framework, limit * 2);

		// If query matched cross-framework idioms, fetch candidate symbols for the mapped equivalents
		if (expansion.hasExpansion && expansion.mappedSymbols.length > 0) {
			const existingIds = new Set(ftsResults.map((r) => r.id));
			const mappedLimit = Math.max(3, Math.floor(limit / 2));
			for (let i = 0; i < Math.min(5, expansion.mappedSymbols.length); i++) {
				const sym = expansion.mappedSymbols[i];
				const mappedMatches = this.db.queryFTS(
					sym,
					options.framework,
					mappedLimit,
				);
				for (const match of mappedMatches) {
					if (!existingIds.has(match.id)) {
						existingIds.add(match.id);
						ftsResults.push({
							...match,
							score: match.score * 0.9,
						});
					}
				}
			}
		}

		// Exact symbol booster & mapped symbol booster
		const normalizedQuery = query.trim().toLowerCase();
		const mappedLower = new Set(
			expansion.mappedSymbols.map((s) => s.toLowerCase()),
		);
		const scoredFTS: SearchResultItem[] = ftsResults.map((item) => {
			const itemTitleLower = item.title.toLowerCase();
			const isExact = itemTitleLower === normalizedQuery;
			const isMapped = mappedLower.has(itemTitleLower);
			let bonus = 0;
			if (isExact) {
				bonus = 100;
			} else if (isMapped) {
				bonus = 50;
			}
			return {
				...item,
				score: item.score + bonus,
				source: 'fts',
			};
		});

		// Pure lexical search: skip Gemini vector embeddings completely
		if (options.lexicalOnly) {
			return scoredFTS.sort((a, b) => b.score - a.score).slice(0, limit);
		}

		// Check if semantic index has enough vectors (symbols require build:index; <100 means only overview/media rows exist)
		const minSemanticItems = options.minSemanticItems ?? this.minSemanticItems;
		const semanticItemCount = this.db.getSemanticItemCount();
		if (semanticItemCount < minSemanticItems) {
			return scoredFTS.sort((a, b) => b.score - a.score).slice(0, limit);
		}

		// Check if semantic search is available
		if (this.embeddingProvider.isAvailable()) {
			const storedModel = this.db.getStoredEmbeddingModel();
			const queryModel = this.embeddingProvider.modelId;
			if (!areEmbeddingModelsCompatible(storedModel, queryModel)) {
				this.reportModelMismatch(
					storedModel ?? 'unknown',
					queryModel ?? this.embeddingProvider.id,
				);
				return scoredFTS.sort((a, b) => b.score - a.score).slice(0, limit);
			}

			const semanticQuery = expansion.hasExpansion
				? expansion.semanticSearchQuery
				: query;
			const queryVec = await this.embeddingProvider.embedQuery(semanticQuery);
			if (queryVec) {
				const minSim = resolveMinSimilarity(
					this.embeddingProvider,
					Boolean(options.preferSemantic),
				);
				const semanticMatches = this.searchSemanticWithVector(
					queryVec,
					options.framework,
					limit,
					minSim,
				);

				if (semanticMatches.length > 0) {
					// Reciprocal Rank Fusion (RRF)
					const rrfScores = new Map<
						string,
						{ item: SearchResultItem; rrf: number }
					>();
					const k = 60;
					const ftsWeight = options.preferSemantic ? 0.7 : 1.0;
					const semWeight = options.preferSemantic ? 1.8 : 1.0;

					// Rank FTS items
					scoredFTS
						.sort((a, b) => b.score - a.score)
						.forEach((item, rank) => {
							const rrf = (1.0 / (k + rank + 1)) * ftsWeight;
							rrfScores.set(item.id, { item, rrf });
						});

					// Rank Semantic items
					semanticMatches.forEach((sem, rank) => {
						const rrfBonus = (1.0 / (k + rank + 1)) * semWeight;
						const existing = rrfScores.get(sem.id);
						if (existing) {
							existing.rrf += rrfBonus;
							existing.item.source = 'hybrid';
							if (sem.mediaUrl && !existing.item.mediaUrl) {
								existing.item.mediaUrl = sem.mediaUrl;
								existing.item.mediaType = sem.mediaType;
							}
						} else {
							const semItem: SearchResultItem = {
								id: sem.id,
								framework: sem.framework,
								title: sem.title,
								kind: sem.kind,
								abstract: sem.summary,
								path: sem.path,
								platforms: [],
								score: sem.similarity * 50,
								source: 'semantic',
								mediaUrl: sem.mediaUrl,
								mediaType: sem.mediaType,
							};
							rrfScores.set(sem.id, { item: semItem, rrf: rrfBonus });
						}
					});

					return [...rrfScores.values()]
						.sort((a, b) => b.rrf - a.rrf)
						.slice(0, limit)
						.map((entry) => entry.item);
				}
			}
		}

		// Default to scored FTS results sorted by score
		return scoredFTS.sort((a, b) => b.score - a.score).slice(0, limit);
	}
}
