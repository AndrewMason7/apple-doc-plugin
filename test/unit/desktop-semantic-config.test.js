import { test } from 'node:test';
import assert from 'node:assert/strict';
import './mock-sdk-loader.js';

test('Semantic Config: DEFAULT_SEMANTIC_CONFIG schema and defaults', async () => {
	const { DEFAULT_SEMANTIC_CONFIG, PROVIDER_OPTIONS, DIMENSION_OPTIONS } =
		await import('../../desktop/src/data/constants.js');

	assert.equal(DEFAULT_SEMANTIC_CONFIG.provider, 'auto');
	assert.equal(DEFAULT_SEMANTIC_CONFIG.dimensions, 768);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.minSimilarity, 0.65);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.preferSemantic, true);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.minSemanticItems, 100);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.autoImportVectors, true);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.enableIdiomExpansion, true);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.metalAcceleration, true);
	assert.equal(DEFAULT_SEMANTIC_CONFIG.maxResults, 20);

	assert.ok(PROVIDER_OPTIONS.some((p) => p.id === 'local'));
	assert.ok(PROVIDER_OPTIONS.some((p) => p.id === 'gemini'));
	assert.ok(DIMENSION_OPTIONS.some((d) => d.id === '768'));
});

test('Semantic Config: load, save, and reset with ctx.storage', async () => {
	const { loadSemanticConfig, saveSemanticConfig, resetSemanticConfig } =
		await import('../../desktop/src/services/semantic-config-service.js');

	const storageMap = new Map();
	const mockCtx = {
		storage: {
			get: (key, fallback) =>
				storageMap.has(key) ? storageMap.get(key) : fallback,
			set: (key, val) => storageMap.set(key, val),
			remove: (key) => storageMap.delete(key),
		},
	};

	// 1. Load when empty -> defaults
	const initial = loadSemanticConfig(mockCtx);
	assert.equal(initial.provider, 'auto');

	// 2. Save custom (must strip any secret key per Catalog Rule 11)
	const custom = {
		...initial,
		provider: 'local',
		dimensions: 1024,
		geminiApiKey: 'should-never-be-persisted',
	};
	const saved = saveSemanticConfig(mockCtx, custom);
	assert.equal(saved, true);
	assert.equal(storageMap.get('semanticConfig').provider, 'local');
	assert.equal(
		'geminiApiKey' in storageMap.get('semanticConfig'),
		false,
		'geminiApiKey must never be persisted to ctx.storage',
	);

	// 3. Reload (also strips any legacy stored secret key)
	storageMap.set('semanticConfig', {
		...storageMap.get('semanticConfig'),
		geminiApiKey: 'legacy-secret',
	});
	const reloaded = loadSemanticConfig(mockCtx);
	assert.equal(reloaded.provider, 'local');
	assert.equal(reloaded.dimensions, 1024);
	assert.equal('geminiApiKey' in reloaded, false);

	// 4. Reset
	const reset = resetSemanticConfig(mockCtx);
	assert.equal(reset.provider, 'auto');
	assert.equal(storageMap.has('semanticConfig'), false);
});

test('Semantic Config: generateEnvSnippet produces valid environment variables without secrets', async () => {
	const { generateEnvSnippet } =
		await import('../../desktop/src/services/semantic-config-service.js');

	const env = generateEnvSnippet({
		provider: 'local',
		dimensions: 768,
		geminiApiKey: 'AIzaSyTest123',
		localModelPath: '/opt/models/gemma.gguf',
		autoImportVectors: false,
	});

	assert.ok(env.includes('APPLE_DOCS_EMBEDDING_PROVIDER=local'));
	assert.ok(env.includes('APPLE_DOCS_EMBEDDING_DIMENSIONS=768'));
	assert.equal(
		env.includes('AIzaSyTest123'),
		false,
		'env snippet must never serialize raw API keys',
	);
	assert.ok(env.includes('# GEMINI_API_KEY=your_gemini_api_key_here'));
	assert.ok(
		env.includes('APPLE_DOCS_EMBEDDING_MODEL_PATH=/opt/models/gemma.gguf'),
	);
	assert.ok(env.includes('APPLE_DOCS_SKIP_AUTO_IMPORT=1'));
});

test('Semantic Config: generateMcpConfigSnippet produces valid JSON schema with env placeholder', async () => {
	const { generateMcpConfigSnippet } =
		await import('../../desktop/src/services/semantic-config-service.js');

	const jsonStr = generateMcpConfigSnippet({
		provider: 'gemini',
		dimensions: 768,
		geminiApiKey: 'AIzaKey',
	});

	const parsed = JSON.parse(jsonStr);
	assert.ok(parsed.mcpServers['apple-docs']);
	assert.equal(
		parsed.mcpServers['apple-docs'].env.APPLE_DOCS_EMBEDDING_PROVIDER,
		'gemini',
	);
	assert.equal(
		parsed.mcpServers['apple-docs'].env.GEMINI_API_KEY,
		'${GEMINI_API_KEY}',
	);
	assert.equal(
		parsed.mcpServers['apple-docs'].env.APPLE_DOCS_EMBEDDING_DIMENSIONS,
		'768',
	);
});

test('Semantic Config: generateDoccIndexCommand produces POSIX-safe CLI invocation', async () => {
	const { generateDoccIndexCommand, generateEnvSnippet } =
		await import('../../desktop/src/services/semantic-config-service.js');

	// Default
	assert.equal(generateDoccIndexCommand(), 'apple-doc-plugin index-xcode');

	// Path only (POSIX single-quoted)
	assert.equal(
		generateDoccIndexCommand({ path: '/tmp/MySDK.doccarchive' }),
		"apple-doc-plugin index-xcode --path '/tmp/MySDK.doccarchive'",
	);

	// Framework filter (POSIX single-quoted)
	assert.equal(
		generateDoccIndexCommand({ framework: 'SwiftUI' }),
		"apple-doc-plugin index-xcode --framework 'SwiftUI'",
	);

	// Dry run mode + quote escaping against shell injection
	assert.equal(
		generateDoccIndexCommand({
			path: "/tmp/Custom's$(id).doccarchive",
			framework: 'CustomUI;rm -rf /',
			dryRun: true,
		}),
		"apple-doc-plugin index-xcode --path '/tmp/Custom'\\''s$(id).doccarchive' --framework 'CustomUI;rm -rf /' --dry-run",
	);

	// Newline/CR stripping in .env export
	const envSafe = generateEnvSnippet({
		provider: 'local',
		localModelPath: '/tmp/model.gguf\nINJECTED=1\r',
	});
	assert.equal(envSafe.includes('\nINJECTED=1'), false);
});

test('Semantic Config: SemanticConfigView renders all sections safely', async () => {
	const { SemanticConfigView } =
		await import('../../desktop/src/components/SemanticConfigView.js');

	const mockCtx = {
		storage: { get: () => null, set: () => {} },
		rest: async () => ({ results: [], ok: true }),
	};

	const vnode = SemanticConfigView({
		ctx: mockCtx,
		stats: { semanticItemCount: 19473, ok: true },
		apiLive: true,
	});
	assert.ok(vnode, 'View must return a vnode');
	assert.equal(vnode.type, 'div');
	assert.ok(Array.isArray(vnode.props.children));
});

test('Semantic Config: modular subcomponents render with strict Separation of Concerns (SoC)', async () => {
	const { DEFAULT_SEMANTIC_CONFIG } =
		await import('../../desktop/src/data/constants.js');
	const { SemanticStatusBanner } =
		await import('../../desktop/src/components/semantic/SemanticStatusBanner.js');
	const { SemanticProviderSection } =
		await import('../../desktop/src/components/semantic/SemanticProviderSection.js');
	const { SemanticDimensionsSection } =
		await import('../../desktop/src/components/semantic/SemanticDimensionsSection.js');
	const { SemanticTuningSection } =
		await import('../../desktop/src/components/semantic/SemanticTuningSection.js');
	const { SemanticSandboxSection } =
		await import('../../desktop/src/components/semantic/SemanticSandboxSection.js');
	const { SemanticIndexingSection } =
		await import('../../desktop/src/components/semantic/SemanticIndexingSection.js');
	const { SemanticExportSection } =
		await import('../../desktop/src/components/semantic/SemanticExportSection.js');

	const mockCtx = {
		storage: { get: () => null, set: () => {} },
	};
	const noop = () => {};

	// 1. Status Banner
	const banner = SemanticStatusBanner({
		config: DEFAULT_SEMANTIC_CONFIG,
		vectorCount: 19473,
		isHybridReady: true,
		isOnline: true,
	});
	assert.ok(banner, 'SemanticStatusBanner must render');
	assert.equal(banner.type, 'div');

	// 2. Provider Section
	const provider = SemanticProviderSection({
		ctx: mockCtx,
		config: DEFAULT_SEMANTIC_CONFIG,
		updateField: noop,
	});
	assert.ok(provider, 'SemanticProviderSection must render');
	assert.equal(provider.type, 'section');

	// 3. Dimensions Section
	const dimensions = SemanticDimensionsSection({
		config: DEFAULT_SEMANTIC_CONFIG,
		updateField: noop,
	});
	assert.ok(dimensions, 'SemanticDimensionsSection must render');
	assert.equal(dimensions.type, 'section');

	// 4. Tuning Section
	const tuning = SemanticTuningSection({
		config: DEFAULT_SEMANTIC_CONFIG,
		updateField: noop,
	});
	assert.ok(tuning, 'SemanticTuningSection must render');
	assert.equal(tuning.type, 'section');

	// 5. Sandbox Section (verifies live `hit.score` renders badge)
	const sandbox = SemanticSandboxSection({
		sandboxQuery: 'NavigationSplitView',
		setSandboxQuery: noop,
		handleRunSandbox: noop,
		sandboxMutation: {
			isPending: false,
			data: {
				latencyMs: 3.2,
				mode: 'semantic',
				results: [
					{
						id: '1',
						title: 'NavigationSplitView',
						framework: 'SwiftUI',
						abstract: 'Split view container',
						score: 0.912,
					},
				],
			},
		},
	});
	assert.ok(sandbox, 'SemanticSandboxSection must render');
	assert.equal(sandbox.type, 'section');
	assert.ok(
		JSON.stringify(sandbox).includes('Score: 0.91'),
		'SemanticSandboxSection must render score badge from hit.score',
	);

	// 6. Indexing Section
	const indexing = SemanticIndexingSection({
		activeStats: { symbolCount: 95899, dbSizeMb: 184.4 },
		vectorCount: 19473,
		isHybridReady: true,
		doccPath: '',
		setDoccPath: noop,
		doccFramework: '',
		setDoccFramework: noop,
		doccDryRun: false,
		setDoccDryRun: noop,
		doccCommand: 'apple-doc-plugin index-xcode',
	});
	assert.ok(indexing, 'SemanticIndexingSection must render');
	assert.equal(indexing.type, 'section');

	// 7. Export Section
	const exportSec = SemanticExportSection({
		handleReset: noop,
		handleSave: noop,
		isDirty: false,
		exportFormat: 'env',
		setExportFormat: noop,
		envSnippet: '# env',
		mcpSnippet: '{}',
	});
	assert.ok(exportSec, 'SemanticExportSection must render');
	assert.equal(exportSec.type, 'section');
});

test('Semantic Config: AppleDocsSemanticPage renders both standalone and inSettings', async () => {
	const { AppleDocsSemanticPage } =
		await import('../../desktop/src/views/settings/AppleDocsSemanticPage.js');

	const mockCtx = {
		storage: { get: () => null, set: () => {} },
	};

	const standalone = AppleDocsSemanticPage({ ctx: mockCtx, inSettings: false });
	assert.ok(standalone, 'Standalone page must render');
	assert.equal(standalone.type, 'div');

	const inSettings = AppleDocsSemanticPage({ ctx: mockCtx, inSettings: true });
	assert.ok(inSettings, 'Settings page must render');
	assert.equal(inSettings.type, 'div');
});

test('Semantic Config: contributions registration and settings page hooks', async () => {
	const { SEMANTIC_ROUTE } =
		await import('../../desktop/src/data/constants.js');
	const { buildContributions, registerContributions } =
		await import('../../desktop/src/contributions/register.js');

	const sink = [];
	let settingsRegistered = null;

	const mockCtx = {
		registerSettingsPage: (page) => {
			settingsRegistered = page;
			return () => {};
		},
		registerMany: (entries) => {
			sink.push(...entries);
			return () => {};
		},
		register: (entry) => {
			sink.push(entry);
			return () => {};
		},
	};

	const entries = buildContributions(mockCtx);
	const dispose = registerContributions(mockCtx, entries);

	assert.ok(
		settingsRegistered,
		'registerSettingsPage must be called when present',
	);
	assert.equal(settingsRegistered.id, 'semantic-search');
	assert.equal(settingsRegistered.title, 'Apple Docs: Semantic Search');
	assert.equal(
		sink.some((c) => c.id === 'semantic-settings'),
		false,
		'fallback SETTINGS_PLUGINS_AREA entry must not duplicate registerSettingsPage',
	);

	// Legacy host without registerSettingsPage falls back cleanly to SETTINGS_PLUGINS_AREA
	const legacySink = [];
	const legacyCtx = {
		registerMany: (list) => {
			legacySink.push(...list);
			return () => {};
		},
	};
	registerContributions(legacyCtx, buildContributions(legacyCtx));
	assert.ok(
		legacySink.some((c) => c.id === 'semantic-settings'),
		'legacy host without registerSettingsPage must register fallback semantic-settings',
	);

	const route = sink.find((c) => c.id === 'semantic-route');
	assert.equal(
		route,
		undefined,
		'standalone semantic-route must not paint over chat; settings lives in Settings -> Plugins',
	);
	assert.equal(
		SEMANTIC_ROUTE,
		'/settings?tab=plugins&plugin=apple-doc-plugin&ppage=semantic-search',
	);

	const palette = sink.find((c) => c.id === 'palette-semantic-config');
	assert.ok(palette, 'palette-semantic-config must be registered');

	assert.equal(typeof dispose, 'function');
});
