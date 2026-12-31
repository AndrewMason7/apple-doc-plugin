import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { AppleDocsDB } from '../src/server/db/database.js';
import {
	isVirtualDbPath,
	resolveSeedDbPath,
} from '../src/server/db/db-path.js';
import {
	indexFrameworkData,
	indexFrameworkTree,
	extractMediaReferences,
} from '../src/server/services/indexer.js';
import { resolveEmbeddingProvider } from '../src/server/services/search/provider-factory.js';
import { embedSymbols } from '../src/server/services/symbol-embeddings.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env file natively if available
if (typeof process.loadEnvFile === 'function') {
	const projectEnv = join(__dirname, '../.env');
	try {
		if (existsSync(projectEnv)) {
			process.loadEnvFile(projectEnv);
		} else {
			process.loadEnvFile();
		}
	} catch {}
}

import { CORE_FRAMEWORKS } from '../src/server/db/frameworks.js';

const args = process.argv.slice(2);
const hasFlag = (flag: string) => args.includes(flag);
const EMBED = hasFlag('--embed');
const SKIP_EMBED = hasFlag('--skip-embed') || hasFlag('--no-embed');

function resolveFrameworkNames(requested: string[]): string[] {
	return requested.map((req) => {
		const match = CORE_FRAMEWORKS.find(
			(cf) => cf.toLowerCase() === req.toLowerCase(),
		);
		return match || req;
	});
}

function parseTargetFrameworks(): readonly string[] {
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg.startsWith('--frameworks=') || arg.startsWith('--framework=')) {
			const prefix = arg.startsWith('--frameworks=')
				? '--frameworks='
				: '--framework=';
			const list = arg
				.slice(prefix.length)
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean);
			if (list.length > 0) return resolveFrameworkNames(list);
		}
		if (arg === '--frameworks' || arg === '--framework') {
			const next = args[i + 1];
			if (next && !next.startsWith('--')) {
				const list = next
					.split(',')
					.map((s) => s.trim())
					.filter(Boolean);
				if (list.length > 0) return resolveFrameworkNames(list);
			}
		}
	}
	return CORE_FRAMEWORKS;
}

const headers = {
	'User-Agent':
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
	referer: 'https://developer.apple.com/documentation',
};

async function fetchJson(url: string, retries = 2): Promise<any | null> {
	for (let attempt = 0; attempt <= retries; attempt++) {
		try {
			const res = await axios.get(url, { headers, timeout: 20000 });
			return res.data;
		} catch (err) {
			if (attempt < retries) {
				await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
				continue;
			}
			console.error(
				`Failed to fetch ${url}:`,
				err instanceof Error ? err.message : err,
			);
			return null;
		}
	}
	return null;
}

async function buildIndex() {
	const dbPath = resolveSeedDbPath();
	if (!isVirtualDbPath(dbPath)) {
		mkdirSync(dirname(dbPath), { recursive: true });
	}

	console.error(`🚀 Initializing database at ${dbPath}...`);
	const db = new AppleDocsDB(dbPath);

	const semantic = resolveEmbeddingProvider();
	const canEmbed = !SKIP_EMBED && semantic.isAvailable();
	if (canEmbed) {
		console.error(
			`✨ Mode: Hybrid (${semantic.id === 'local-gguf' ? 'Local EmbeddingGemma 2 GGUF' : 'Gemini'} detected, ${semantic.dimensions}-d vector embeddings enabled).`,
		);
	} else {
		console.error(
			'ℹ️ Mode: FTS-only (No local model or Gemini credentials; offline SQLite indexing).',
		);
	}

	const targetFrameworks = parseTargetFrameworks();
	const isPartial = targetFrameworks.length !== CORE_FRAMEWORKS.length;
	console.error(
		`🎯 Target frameworks (${targetFrameworks.length}): ${targetFrameworks.join(', ')}`,
	);

	let totalIndexed = 0;

	for (const framework of targetFrameworks) {
		const slug = framework.toLowerCase();
		console.error(`\n▶ Starting indexing: ${framework}...`);

		try {
			// 1. Fetch comprehensive index tree
			const indexUrl = `https://developer.apple.com/tutorials/data/index/${slug}`;
			const treeData = await fetchJson(indexUrl);
			if (treeData) {
				const treeCount = indexFrameworkTree(db, framework, treeData);
				console.error(`   • Indexed ${treeCount} symbol tree nodes`);
				totalIndexed += treeCount;
			} else {
				console.warn(`   ⚠ No tree data returned for ${framework}`);
			}

			// 2. Fetch framework overview documentation (contains rich abstracts for top symbols)
			const docUrl = `https://developer.apple.com/tutorials/data/documentation/${slug}.json`;
			const docData = await fetchJson(docUrl);
			if (docData) {
				const count = indexFrameworkData(db, framework, docData);
				console.error(
					`   • Enriched ${count} symbols with full documentation abstracts`,
				);

				// Embed framework overview if semantic enabled
				if (canEmbed && docData.metadata?.title) {
					const title = docData.metadata.title;
					const abstract = docData.abstract
						? Array.isArray(docData.abstract)
							? docData.abstract.map((p: any) => p.text || '').join(' ')
							: ''
						: '';
					const summary = `${title}: ${abstract}`.trim();
					const vec = await semantic.embedDocument(abstract || summary, title);
					if (vec) {
						db.insertSemanticItem({
							id: `tech-${slug}`,
							framework,
							title,
							kind: 'technology',
							summary,
							path: `/documentation/${slug}`,
							embedding: vec,
						});
						console.error(`   • Embedded overview for ${framework}`);
					}
				}

				// Extract and embed visual media previews (diagrams, layout screenshots)
				if (canEmbed) {
					const mediaItems = extractMediaReferences(docData);
					if (mediaItems.length > 0) {
						console.error(
							`   • Found ${mediaItems.length} visual media references; embedding...`,
						);
						for (const item of mediaItems) {
							try {
								const imgRes = await axios.get(item.url, {
									responseType: 'arraybuffer',
									headers,
									timeout: 10000,
								});
								const base64 = Buffer.from(imgRes.data).toString('base64');
								const vec =
									'embedMultimodal' in semantic &&
									typeof (semantic as any).embedMultimodal === 'function'
										? await (semantic as any).embedMultimodal(
												item.alt,
												base64,
												item.mimeType,
											)
										: await semantic.embedDocument(item.alt, item.identifier);
								if (vec) {
									db.insertSemanticItem({
										id: `media-${item.identifier}`,
										framework,
										title: item.alt ? item.alt.slice(0, 100) : item.identifier,
										kind: 'ui_preview',
										summary: item.alt || `${framework} layout preview`,
										path: `/documentation/${slug}`,
										mediaUrl: item.url,
										mediaType: item.mimeType,
										embedding: vec,
									});
									console.error(
										`     ✓ Embedded visual preview: ${item.identifier}`,
									);
								}
							} catch (err) {
								console.warn(
									`     ⚠ Could not embed media ${item.url}:`,
									err instanceof Error ? err.message : err,
								);
							}
						}
					}
				}
			}
			console.error(`✔ Finished indexing: ${framework}`);
		} catch (err) {
			console.error(
				`✖ Failed indexing ${framework}, continuing to next framework:`,
				err instanceof Error ? err.message : err,
			);
		}
	}

	const shouldEmbedSymbols = canEmbed && (EMBED || (!isPartial && !SKIP_EMBED));
	if (shouldEmbedSymbols) {
		// Framework overviews and media previews alone never fill the hybrid
		// threshold; the symbol layer is what semantic_search actually needs.
		console.error('\n🧠 Embedding symbol layer...');
		const embedded = await embedSymbols(db, semantic, {
			batchSize: 500,
			onProgress: ({ done, total }) =>
				console.error(`   • ${done}/${total} symbols embedded`),
		});
		console.error(
			`   • Symbols embedded: ${embedded.embedded} (skipped ${embedded.skipped}, failed ${embedded.failed})`,
		);
	}

	console.error(
		'\n🔧 Rebuilding SQLite FTS5 index for 100% token consistency...',
	);
	db.rebuildFTS();

	// Record Task 8 snapshot metadata
	const builtAt = new Date().toISOString();
	db.setMeta('built_at', builtAt);
	db.setMeta('frameworks', JSON.stringify(CORE_FRAMEWORKS));
	db.setMeta('symbol_count', String(db.getSymbolCount()));
	db.setMeta('has_embeddings', String(db.hasEmbeddings()));
	db.setMeta('semantic_item_count', String(db.getSemanticItemCount()));
	console.error(`📝 Saved index metadata (built_at: ${builtAt})`);

	console.error('🧹 Running SQLite WAL checkpoint and VACUUM...');
	db.checkpointAndVacuum();

	console.error(
		`\n🎉 Indexing complete! Total symbols indexed: ${totalIndexed}`,
	);
	db.close();
}

buildIndex().catch((err) => {
	console.error('Fatal error building index:', err);
	process.exit(1);
});
