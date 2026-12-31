import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
	ListResourcesRequestSchema,
	ListResourceTemplatesRequestSchema,
	ReadResourceRequestSchema,
	McpError,
	ErrorCode,
} from '@modelcontextprotocol/sdk/types.js';
import type { ServerContext } from './context.js';
import { CORE_FRAMEWORKS } from './db/frameworks.js';
import { logger } from './logger.js';
import { redactSensitiveText } from './logger/redactor.js';
import { isAutoImportInFlight } from './services/download-vectors.js';
import { areEmbeddingModelsCompatible } from './services/search/embedding-provider.js';

const MCP_RESOURCE_NOT_FOUND = -32002;

const STATIC_RESOURCES = [
	{
		uri: 'apple-docs://status',
		name: 'Apple Documentation - Runtime Corpus & Search Status',
		description:
			'Offline SQLite FTS5 corpus counts, corpus SHA-256 provenance, and active lexical vs. hybrid vector search mode.',
		mimeType: 'application/json',
	},
	{
		uri: 'apple-docs://frameworks',
		name: 'Apple Documentation - Indexed Frameworks',
		description:
			'Complete list of indexed Apple frameworks with symbol counts and platform availability.',
		mimeType: 'application/json',
	},
];

const jsonResource = (uri: string, payload: unknown) => ({
	contents: [
		{
			uri,
			mimeType: 'application/json',
			text: JSON.stringify(payload, null, 2),
		},
	],
});

export function registerResources(
	server: Server,
	context: ServerContext,
): void {
	const { db } = context;

	// List static resources only (per-framework symbol lists use the URI template)
	server.setRequestHandler(ListResourcesRequestSchema, async () => ({
		resources: STATIC_RESOURCES,
	}));

	// List URI templates for dynamic expansion
	server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
		resourceTemplates: [
			{
				uriTemplate: 'apple-docs://symbols/{framework}',
				name: 'Apple Documentation - Framework Symbols',
				description:
					'Primary types, protocols, structs, and symbols for a specific Apple framework.',
				mimeType: 'application/json',
			},
		],
	}));

	// Read resource content
	server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
		const { uri } = request.params;

		if (uri === 'apple-docs://status') {
			if (!db) {
				return jsonResource(uri, {
					uri,
					healthy: true,
					totalFrameworks: CORE_FRAMEWORKS.length,
					coreFrameworks: CORE_FRAMEWORKS.length,
					symbolCount: 0,
					semanticItemCount: 0,
					hybridEnabled: false,
					searchMode: 'dynamic-cdn-fallback',
					hydrating: false,
					builtAt: null,
					corpusSha256: null,
				});
			}

			try {
				db.assertNotReplaced();
				const readability = db.probeReadability();
				if (!readability.readable) {
					return jsonResource(uri, {
						uri,
						healthy: false,
						error: redactSensitiveText(readability.error),
						totalFrameworks: CORE_FRAMEWORKS.length,
						coreFrameworks: CORE_FRAMEWORKS.length,
						symbolCount: 0,
						semanticItemCount: 0,
						hybridEnabled: false,
						searchMode: 'unreadable',
						hydrating: false,
						builtAt: null,
						corpusSha256: null,
					});
				}

				const embeddingStatus = db.getEmbeddingStatus();
				const hydrating =
					!embeddingStatus.storageHasVectors && isAutoImportInFlight();
				const storedVectorWidth = embeddingStatus.storageHasVectors
					? db.getStoredVectorWidth()
					: null;
				const storedEmbeddingModel = embeddingStatus.storageHasVectors
					? db.getStoredEmbeddingModel()
					: null;
				const provider = context.searchEngine?.embeddingProvider;
				const expectedDimensions = provider?.dimensions ?? 0;
				const expectedModel = provider?.modelId;

				const dimensionMismatch =
					storedVectorWidth !== null &&
					storedVectorWidth > 0 &&
					expectedDimensions > 0 &&
					storedVectorWidth !== expectedDimensions
						? { stored: storedVectorWidth, expected: expectedDimensions }
						: null;

				const modelMismatch =
					storedEmbeddingModel &&
					expectedModel &&
					!areEmbeddingModelsCompatible(storedEmbeddingModel, expectedModel)
						? { stored: storedEmbeddingModel, expected: expectedModel }
						: null;

				const searchMode = hydrating
					? 'hydrating'
					: dimensionMismatch
						? `${embeddingStatus.mode} (dimension mismatch)`
						: modelMismatch
							? `${embeddingStatus.mode} (model mismatch)`
							: embeddingStatus.mode;

				const hybridEnabled =
					embeddingStatus.hybridEnabled &&
					!hydrating &&
					!dimensionMismatch &&
					!modelMismatch;

				const frameworkCount = new Set([
					...CORE_FRAMEWORKS,
					...db.getFrameworks(),
				]).size;

				return jsonResource(uri, {
					uri,
					healthy: true,
					totalFrameworks: frameworkCount,
					coreFrameworks: CORE_FRAMEWORKS.length,
					symbolCount: db.getSymbolCount(),
					semanticItemCount: embeddingStatus.semanticItemCount,
					hybridEnabled,
					searchMode,
					hydrating,
					storedVectorWidth,
					storedEmbeddingModel,
					dimensionMismatch,
					modelMismatch,
					builtAt: db.getMeta('built_at') ?? null,
					corpusSha256: db.getMeta('corpus_sha256') ?? null,
				});
			} catch (err) {
				const safeError = redactSensitiveText(
					err instanceof Error ? err.message : String(err),
				);
				return jsonResource(uri, {
					uri,
					healthy: false,
					error: safeError,
					totalFrameworks: CORE_FRAMEWORKS.length,
					coreFrameworks: CORE_FRAMEWORKS.length,
					symbolCount: 0,
					semanticItemCount: 0,
					hybridEnabled: false,
					searchMode: 'unavailable',
					hydrating: false,
					builtAt: null,
					corpusSha256: null,
				});
			}
		}

		if (uri === 'apple-docs://frameworks') {
			let frameworkData: Array<{
				name: string;
				symbolCount: number;
				primaryTypeCount: number;
			}> = [];

			if (db) {
				db.assertNotReplaced();
				const countsList = db.getFrameworkSymbolCounts();
				const countMap = new Map<string, number>(
					countsList.map((c) => [c.framework, c.count]),
				);
				const primaryCountsList = db.getFrameworkPrimarySymbolCounts();
				const primaryMap = new Map<string, number>(
					primaryCountsList.map((c) => [c.framework, c.count]),
				);
				const allFrameworks = Array.from(
					new Set([...CORE_FRAMEWORKS, ...countsList.map((c) => c.framework)]),
				).sort();
				frameworkData = allFrameworks.map((name) => ({
					name,
					symbolCount: countMap.get(name) ?? 0,
					primaryTypeCount: primaryMap.get(name) ?? 0,
				}));
			} else {
				frameworkData = [...CORE_FRAMEWORKS].sort().map((name) => ({
					name,
					symbolCount: 0,
					primaryTypeCount: 0,
				}));
			}

			return jsonResource(uri, {
				uri,
				totalFrameworks: frameworkData.length,
				frameworks: frameworkData,
			});
		}

		const symbolsPrefix = 'apple-docs://symbols/';
		if (uri.startsWith(symbolsPrefix)) {
			let decodedFramework: string;
			try {
				decodedFramework = decodeURIComponent(
					uri.slice(symbolsPrefix.length).trim(),
				);
			} catch {
				throw new McpError(
					ErrorCode.InvalidParams,
					'Malformed percent-encoding in resource URI',
				);
			}

			const rawFramework = decodedFramework.trim();
			if (!rawFramework) {
				throw new McpError(
					ErrorCode.InvalidParams,
					'Framework name is required in uri (e.g. apple-docs://symbols/SwiftUI)',
				);
			}

			const lowerTarget = rawFramework.toLowerCase();
			let matchedFramework: string | undefined = CORE_FRAMEWORKS.find(
				(f) => f.toLowerCase() === lowerTarget,
			);

			if (!matchedFramework && db) {
				db.assertNotReplaced();
				matchedFramework = db
					.getFrameworks()
					.find((f) => f.toLowerCase() === lowerTarget);
			}

			if (!matchedFramework) {
				throw new McpError(
					MCP_RESOURCE_NOT_FOUND,
					`Framework "${rawFramework}" is not recognized as an Apple framework`,
				);
			}

			db?.assertNotReplaced();
			const symbols = db ? db.getPrimarySymbols(matchedFramework, 200) : [];
			return jsonResource(uri, {
				uri,
				framework: matchedFramework,
				count: symbols.length,
				symbols,
			});
		}

		logger.warn(`Resource not found for URI: ${uri}`);
		throw new McpError(MCP_RESOURCE_NOT_FOUND, `Unknown resource URI: ${uri}`);
	});
}
