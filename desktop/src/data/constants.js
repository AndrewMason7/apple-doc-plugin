/**
 * Apple Developer Documentation Studio — Constants
 */

export const PLUGIN_ID = 'apple-doc-plugin';
export const STUDIO_ROUTE = '/apple-docs';
export const SEMANTIC_ROUTE =
	'/settings?tab=plugins&plugin=apple-doc-plugin&ppage=semantic-search';

export const TOP_FRAMEWORK_PILLS = [
	'',
	'SwiftUI',
	'SwiftData',
	'Observation',
	'Foundation',
	'UIKit',
	'AppKit',
	'Security',
	'StoreKit',
	'Vision',
];

export const DEFAULT_SEMANTIC_CONFIG = {
	provider: 'auto', // 'auto' | 'local' | 'gemini' | 'lexical'
	localModelPath: '',
	dimensions: 768, // 128 | 256 | 512 | 768 | 1024 | 1536 | 2048 | 3072
	minSimilarity: 0.65, // 0.0 - 1.0
	preferSemantic: true, // boolean
	minSemanticItems: 100, // threshold
	autoImportVectors: true, // boolean
	enableIdiomExpansion: true, // boolean
	maxResults: 20, // 5 - 100
	metalAcceleration: true, // boolean
};

export const PROVIDER_OPTIONS = [
	{
		id: 'auto',
		label: 'Auto (Recommended)',
		desc: 'Local GGUF if downloaded, else Gemini API if key set, else FTS5 lexical.',
	},
	{
		id: 'local',
		label: 'Local GGUF (Offline)',
		desc: 'EmbeddingGemma 2 via node-llama-cpp with Metal GPU acceleration. 100% private.',
	},
	{
		id: 'gemini',
		label: 'Cloud Gemini API',
		desc: 'Google Gemini Embedding-2 (768-d). Highest ranking quality with diagram previews.',
	},
	{
		id: 'lexical',
		label: 'Lexical BM25 Only',
		desc: 'SQLite FTS5 keyword matching only. Zero vector overhead and zero network calls.',
	},
];

export const DIMENSION_OPTIONS = [
	{ id: '128', label: '128-d (Ultra-compact)' },
	{ id: '256', label: '256-d (Compact)' },
	{ id: '512', label: '512-d (Medium)' },
	{ id: '768', label: '768-d (Shipped Corpus Standard)' },
	{ id: '1024', label: '1024-d (High)' },
	{ id: '1536', label: '1536-d (Dense)' },
	{ id: '2048', label: '2048-d (Very Dense)' },
	{ id: '3072', label: '3072-d (Maximum)' },
];

export const PRESET_SEMANTIC_QUERIES = [
	'React useEffect equivalent',
	'prevent sheet swipe dismiss',
	'biometric face id login',
	'three column sidebar split view',
	'store sensitive keychain tokens',
	'shared preferences local storage',
];
