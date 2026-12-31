import { test } from 'node:test';
import assert from 'node:assert/strict';
import './mock-sdk-loader.js';

test('Dock Prefs: DEFAULT_DOCK_PREFS and filter constants', async () => {
	const {
		DEFAULT_DOCK_PREFS,
		QUICK_PILL_FRAMEWORKS,
		PLATFORM_FILTER_OPTIONS,
		RESULT_LIMIT_OPTIONS,
	} = await import('../../desktop/src/data/constants.js');

	assert.equal(DEFAULT_DOCK_PREFS.defaultPlatform, '');
	assert.equal(DEFAULT_DOCK_PREFS.liveEnrichment, true);
	assert.equal(DEFAULT_DOCK_PREFS.semanticSearch, true);
	assert.equal(DEFAULT_DOCK_PREFS.maxResults, 20);
	assert.deepEqual(QUICK_PILL_FRAMEWORKS, [
		'',
		'SwiftUI',
		'FoundationModels',
		'SwiftData',
		'UIKit',
	]);
	assert.ok(PLATFORM_FILTER_OPTIONS.some((p) => p.id === 'iOS'));
	assert.ok(PLATFORM_FILTER_OPTIONS.some((p) => p.id === 'visionOS'));
	assert.ok(RESULT_LIMIT_OPTIONS.some((r) => r.id === '20'));
});

test('Dock Prefs: load, save, reset, and sanitize corrupted ctx.storage', async () => {
	const {
		loadDockPrefs,
		saveDockPrefs,
		resetDockPrefs,
		subscribeDockPrefs,
		clearDockPrefsListeners,
	} = await import('../../desktop/src/services/dock-prefs-service.js');

	const storageMap = new Map();
	const mockCtx = {
		storage: {
			get: (key, fallback) =>
				storageMap.has(key) ? storageMap.get(key) : fallback,
			set: (key, val) => storageMap.set(key, val),
			remove: (key) => storageMap.delete(key),
		},
	};

	const initial = loadDockPrefs(mockCtx);
	assert.deepEqual(initial, {
		defaultPlatform: '',
		liveEnrichment: true,
		semanticSearch: true,
		maxResults: 20,
	});

	let notified = null;
	const unsub = subscribeDockPrefs((next) => {
		notified = next;
	});

	const saved = saveDockPrefs(mockCtx, {
		defaultPlatform: 'iOS',
		liveEnrichment: false,
		semanticSearch: false,
		maxResults: 50,
		geminiApiKey: 'must-never-persist',
	});
	assert.equal(saved, true);
	assert.equal(notified?.defaultPlatform, 'iOS');
	assert.equal(notified?.liveEnrichment, false);
	assert.equal(notified?.semanticSearch, false);
	assert.equal(notified?.maxResults, 50);
	assert.equal('geminiApiKey' in storageMap.get('dockPrefs'), false);

	// Corrupted storage values must sanitize safely
	storageMap.set('dockPrefs', 'corrupted-string');
	assert.deepEqual(loadDockPrefs(mockCtx), {
		defaultPlatform: '',
		liveEnrichment: true,
		semanticSearch: true,
		maxResults: 20,
	});

	storageMap.set('dockPrefs', {
		defaultPlatform: 'EvilPlatform',
		liveEnrichment: 'no',
		semanticSearch: 'off',
		maxResults: 999999,
	});
	const sanitized = loadDockPrefs(mockCtx);
	assert.equal(sanitized.defaultPlatform, '');
	assert.equal(sanitized.liveEnrichment, true);
	assert.equal(sanitized.semanticSearch, true);
	assert.equal(sanitized.maxResults, 50);

	for (const badLimit of [null, '', false, []]) {
		storageMap.set('dockPrefs', { maxResults: badLimit });
		assert.equal(
			loadDockPrefs(mockCtx).maxResults,
			20,
			`Non-numeric maxResults (${JSON.stringify(badLimit)}) must fall back to 20, not 5`,
		);
	}

	unsub();
	const reset = resetDockPrefs(mockCtx);
	assert.equal(reset.defaultPlatform, '');
	assert.equal(storageMap.has('dockPrefs'), false);
	clearDockPrefsListeners();
});

test('Dock Open State: loadDockOpenState and saveDockOpenState persist across restarts', async () => {
	const { loadDockOpenState, saveDockOpenState } =
		await import('../../desktop/src/services/dock-prefs-service.js');
	const { buildContributions, registerContributions } =
		await import('../../desktop/src/contributions/register.js');
	const { safeClosePane, safeOpenPane } =
		await import('../../desktop/src/services/host-bridge.js');

	assert.equal(typeof loadDockOpenState, 'function');
	assert.equal(typeof saveDockOpenState, 'function');

	const storageMap = new Map();
	const registered = [];
	const createCtx = () => ({
		storage: {
			get: (k, fb) => (storageMap.has(k) ? storageMap.get(k) : fb),
			set: (k, v) => storageMap.set(k, v),
		},
		register: (entry) => {
			registered.push(entry.id);
			return () => {
				const idx = registered.indexOf(entry.id);
				if (idx >= 0) registered.splice(idx, 1);
			};
		},
		registerMany: (list) => {
			for (const e of list) registered.push(e.id);
			return () => {};
		},
		registerSettingsPage: () => () => {},
	});

	// Default on first boot: open (true)
	const ctx1 = createCtx();
	assert.equal(loadDockOpenState(ctx1), true);
	const dispose1 = registerContributions(ctx1, buildContributions(ctx1));
	assert.ok(registered.includes('inspector-pane'));

	// User clicks Close Dock -> persists false and removes pane
	assert.equal(safeClosePane('inspector-pane'), true);
	assert.equal(loadDockOpenState(ctx1), false);
	assert.equal(registered.includes('inspector-pane'), false);
	dispose1();

	// Simulated app restart: dock stays closed until explicitly opened
	registered.length = 0;
	const ctx2 = createCtx();
	const dispose2 = registerContributions(ctx2, buildContributions(ctx2));
	assert.equal(
		registered.includes('inspector-pane'),
		false,
		'Dock must stay closed after restart when user previously closed it',
	);

	// User clicks Open Apple Docs Dock -> re-registers and persists true
	assert.equal(safeOpenPane('inspector-pane'), true);
	assert.equal(registered.includes('inspector-pane'), true);
	assert.equal(loadDockOpenState(ctx2), true);

	// Plugin unload must NOT overwrite dockOpen back to false
	dispose2();
	assert.equal(loadDockOpenState(ctx2), true);
});

test('Recent Symbols: record dedupes, caps at 8, sanitizes bad entries, and clears', async () => {
	const {
		loadRecentSymbols,
		recordRecentSymbol,
		clearRecentSymbols,
		clearDockPrefsListeners,
	} = await import('../../desktop/src/services/dock-prefs-service.js');

	const storageMap = new Map();
	const mockCtx = {
		storage: {
			get: (key, fallback) =>
				storageMap.has(key) ? storageMap.get(key) : fallback,
			set: (key, val) => storageMap.set(key, val),
			remove: (key) => storageMap.delete(key),
		},
	};

	assert.deepEqual(loadRecentSymbols(mockCtx), []);

	for (let i = 1; i <= 10; i++) {
		recordRecentSymbol(mockCtx, {
			title: `Symbol${i}`,
			framework: 'SwiftUI',
			kind: 'struct',
			path: `/documentation/swiftui/symbol${i}`,
		});
	}
	const afterTen = loadRecentSymbols(mockCtx);
	assert.equal(afterTen.length, 8, 'Recents must cap at 8 items');
	assert.equal(afterTen[0].title, 'Symbol10');

	// Recording an existing symbol moves it to front without duplicating
	recordRecentSymbol(mockCtx, {
		title: 'Symbol5',
		framework: 'SwiftUI',
		kind: 'struct',
		path: '/documentation/swiftui/symbol5',
	});
	const deduped = loadRecentSymbols(mockCtx);
	assert.equal(deduped.length, 8);
	assert.equal(deduped[0].title, 'Symbol5');

	// Corrupted array entries in storage are dropped cleanly
	storageMap.set('recentSymbols', [null, 42, { title: '' }, deduped[0]]);
	const cleaned = loadRecentSymbols(mockCtx);
	assert.equal(cleaned.length, 1);
	assert.equal(cleaned[0].title, 'Symbol5');

	clearRecentSymbols(mockCtx);
	assert.deepEqual(loadRecentSymbols(mockCtx), []);
	clearDockPrefsListeners();
});

test('Search & Host Bridge: platform filter, live toggle, and dock framework jump propagate cleanly', async () => {
	const { fetchPluginSearch, fetchPluginDoc } =
		await import('../../desktop/src/services/search-service.js');
	const {
		requestDockFrameworkSearch,
		subscribeDockSearchIntent,
		getSidePaneTab,
		clearSidePaneTabListeners,
	} = await import('../../desktop/src/services/host-bridge.js');

	const seenUrls = [];
	const mockCtx = {
		rest: async (url) => {
			seenUrls.push(url);
			if (url.startsWith('/search')) return { results: [] };
			return { ok: true, path: '/documentation/swiftui/view' };
		},
	};

	await fetchPluginSearch(mockCtx, {
		q: 'NavigationStack',
		framework: 'SwiftUI',
		platform: 'iOS',
		limit: 15,
	});
	assert.ok(
		seenUrls[0].includes('platform=iOS') && seenUrls[0].includes('limit=15'),
		`Expected platform=iOS & limit=15 in ${seenUrls[0]}`,
	);

	await fetchPluginDoc(mockCtx, {
		path: '/documentation/swiftui/view',
		framework: 'SwiftUI',
		live: false,
	});
	assert.ok(
		seenUrls[1].includes('live=false'),
		`Expected live=false in ${seenUrls[1]}`,
	);

	let jumpedTo = null;
	const unsub = subscribeDockSearchIntent((intent) => {
		jumpedTo = intent;
	});
	requestDockFrameworkSearch('FoundationModels');
	assert.equal(getSidePaneTab(), 'docs');
	assert.deepEqual(jumpedTo, { framework: 'FoundationModels', query: '' });
	unsub();

	// Unmounted dock jump: firing BEFORE subscribe/mount must buffer and deliver once
	requestDockFrameworkSearch('RealityKit', 'Entity');
	let lateJumped = null;
	const unsubLate = subscribeDockSearchIntent((intent) => {
		lateJumped = intent;
	});
	assert.deepEqual(
		lateJumped,
		{ framework: 'RealityKit', query: 'Entity' },
		'Buffered jump intent must deliver when dock mounts after Settings click',
	);
	unsubLate();

	let replayJumped = null;
	const unsubReplay = subscribeDockSearchIntent((intent) => {
		replayJumped = intent;
	});
	assert.equal(
		replayJumped,
		null,
		'Consumed jump intent must not replay on subsequent mounts',
	);
	unsubReplay();
	clearSidePaneTabListeners();
});

function collectTextAndClicks(node, clicks = [], depth = 0) {
	if (!node || typeof node !== 'object' || depth > 20) return '';
	let out = '';
	if (typeof node.props?.onClick === 'function') {
		clicks.push({ fn: node.props.onClick, node });
	}
	if (typeof node.type === 'function') {
		const rendered = node.type(node.props || {});
		if (rendered) out += collectTextAndClicks(rendered, clicks, depth + 1);
	}
	const ch = node.props?.children;
	if (typeof ch === 'string' || typeof ch === 'number') {
		out += String(ch) + ' ';
	} else if (Array.isArray(ch)) {
		for (const item of ch) {
			if (typeof item === 'string' || typeof item === 'number') {
				out += String(item) + ' ';
			} else {
				out += collectTextAndClicks(item, clicks, depth + 1);
			}
		}
	} else if (ch && typeof ch === 'object') {
		out += collectTextAndClicks(ch, clicks, depth + 1);
	}
	if (Array.isArray(node.props?.options)) {
		out += node.props.options.map((o) => o.label).join(' ') + ' ';
	}
	return out;
}

test('Pure Hermes Settings: AppleDocsSettingsView renders clean index health, dock prefs, and 49-framework grid with zero Node MCP bloat', async () => {
	const { AppleDocsSettingsView } =
		await import('../../desktop/src/components/AppleDocsSettingsView.js');
	const { subscribeDockSearchIntent, clearSidePaneTabListeners } =
		await import('../../desktop/src/services/host-bridge.js');

	const clicks = [];
	const tree = AppleDocsSettingsView({ ctx: {} });
	const text = collectTextAndClicks(tree, clicks);

	assert.ok(text.includes('118,255'), 'Must display 118,255 symbol count');
	assert.ok(text.includes('49'), 'Must display 49 framework count');
	assert.ok(
		text.includes('Enable Semantic Search'),
		'Must expose an explicit Semantic Search on/off Switch in Settings',
	);
	assert.ok(
		text.includes('Download 768-d Vectors'),
		'Must expose 1-click GitHub Release 768-d vector hydration button in Settings',
	);
	assert.ok(
		text.includes('GEMINI_API_KEY'),
		'Must display Catalog Rule 11 Hermes profile secret status for GEMINI_API_KEY',
	);
	assert.ok(
		text.includes('FoundationModels') && text.includes('SwiftUI'),
		'Must render 49-framework coverage explorer',
	);
	assert.ok(
		text.includes('visionOS'),
		'Must expose default platform filter pills',
	);

	// Zero Node MCP / GGUF / scary orange vector bloat
	for (const bloat of ['Vectors Needed', 'GGUF', 'Matryoshka', 'mcpServers']) {
		assert.equal(
			text.includes(bloat),
			false,
			`Pure Hermes Settings must not include legacy Node MCP bloat: ${bloat}`,
		);
	}

	// Clicking a framework chip jumps to the right dock filtered by that framework
	let jumped = null;
	const unsub = subscribeDockSearchIntent((intent) => {
		jumped = intent;
	});
	const fmClick = clicks.find((c) =>
		collectTextAndClicks(c.node).includes('FoundationModels'),
	);
	assert.ok(fmClick, 'Must render clickable FoundationModels framework chip');
	fmClick.fn();
	assert.deepEqual(jumped, { framework: 'FoundationModels', query: '' });

	unsub();
	clearSidePaneTabListeners();
});

test('Pure Hermes Settings: AppleDocsSemanticPage and registerContributions wire cleanly', async () => {
	const { AppleDocsSemanticPage } =
		await import('../../desktop/src/views/settings/AppleDocsSemanticPage.js');
	const { buildContributions, registerContributions } =
		await import('../../desktop/src/contributions/register.js');

	const pageInSettings = AppleDocsSemanticPage({ ctx: {}, inSettings: true });
	assert.ok(collectTextAndClicks(pageInSettings).includes('118,255'));

	const pageStandalone = AppleDocsSemanticPage({ ctx: {}, inSettings: false });
	assert.ok(collectTextAndClicks(pageStandalone).includes('118,255'));

	let settingsPage = null;
	const sink = [];
	const dispose = registerContributions(
		{
			registerSettingsPage: (p) => {
				settingsPage = p;
				return () => {};
			},
			registerMany: (list) => {
				sink.push(...list);
				return () => {};
			},
		},
		buildContributions({
			registerSettingsPage: () => () => {},
		}),
	);

	assert.ok(settingsPage);
	assert.equal(settingsPage.id, 'semantic-search');
	assert.equal(settingsPage.title, 'Apple Docs');
	assert.equal(typeof dispose, 'function');
	dispose();
});
