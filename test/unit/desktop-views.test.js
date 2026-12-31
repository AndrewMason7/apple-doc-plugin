import test from 'node:test';
import assert from 'node:assert/strict';
import './mock-sdk-loader.js';

function evaluateTree(node, depth = 0) {
	if (!node || typeof node !== 'object' || depth > 20) return '';
	let out = '';
	if (typeof node.type === 'function') {
		const rendered = node.type(node.props || {});
		if (rendered) out += evaluateTree(rendered, depth + 1);
	}
	const ch = node.props?.children;
	if (typeof ch === 'string' || typeof ch === 'number') {
		out += String(ch) + ' ';
	} else if (Array.isArray(ch)) {
		for (const item of ch) {
			if (typeof item === 'string' || typeof item === 'number') {
				out += String(item) + ' ';
			} else {
				out += evaluateTree(item, depth + 1);
			}
		}
	} else if (ch && typeof ch === 'object') {
		out += evaluateTree(ch, depth + 1);
	}
	if (Array.isArray(node.props?.options)) {
		out += node.props.options.map((o) => o.label).join(' ') + ' ';
	}
	return out;
}

test('DocsHomeFeed renders recents, React-to-SwiftUI idioms, and iOS 27.4 chips', async () => {
	const { DocsHomeFeed } =
		await import('../../desktop/src/components/DocsHomeFeed.js');

	assert.equal(typeof DocsHomeFeed, 'function');
	const tree = DocsHomeFeed({
		ctx: {},
		recentSymbols: [
			{
				id: '/documentation/swiftui/navigationstack',
				title: 'NavigationStack',
				framework: 'SwiftUI',
				kind: 'struct',
				path: '/documentation/swiftui/navigationstack',
			},
		],
		onSelectSymbol: () => {},
		onSelectQuery: () => {},
		onSelectFramework: () => {},
		onClearRecents: () => {},
	});
	const text = evaluateTree(tree);
	assert.ok(text.includes('NavigationStack'), 'Must render recent symbol');
	assert.ok(text.includes('useEffect'), 'Must render React idiom shortcut');
	assert.ok(
		text.includes('FoundationModels'),
		'Must render iOS 27.4 framework chip',
	);
});

test('CompactCompilerLab boots clean and empty without pre-stuffed error walls', async () => {
	const { CompactCompilerLab } =
		await import('../../desktop/src/views/panes/AppleDocsCompilerPane.js');

	const tree = CompactCompilerLab({ ctx: {} });
	const text = evaluateTree(tree);
	assert.equal(
		text.includes('navigationBarItems'),
		false,
		'Diagnose mode must start clean without pre-filled error findings',
	);
	assert.equal(
		text.includes('Diagnose Errors'),
		false,
		'Auto-diagnose mode must not render a manual submit button bar',
	);
	assert.ok(
		text.includes('SwiftUI') && text.includes('Combine'),
		'Empty state must expose compact sample pills',
	);
});

test('AppleDocsSidePane renders borderless minimalist chrome, pill filters, and Smart Home Feed', async () => {
	const { AppleDocsSidePane } =
		await import('../../desktop/src/views/panes/AppleDocsSidePane.js');
	const { AppleDocsStatusChip, formatCompactCount } =
		await import('../../desktop/src/views/status/AppleDocsStatusChip.js');
	const { setSidePaneTab } =
		await import('../../desktop/src/services/host-bridge.js');

	assert.equal(formatCompactCount(118255), '118.3k');

	setSidePaneTab('docs');
	const docsTree = AppleDocsSidePane({ ctx: {} });
	const docsText = evaluateTree(docsTree);

	assert.ok(
		docsText.includes('Docs') && docsText.includes('Diagnose'),
		'Top header must expose compact Docs | Diagnose toggle',
	);
	assert.equal(
		docsText.includes('FTS5'),
		false,
		'Redundant Hybrid | FTS5 toggle must be removed from search bar',
	);
	assert.equal(
		docsText.includes('More frameworks…'),
		false,
		'More selector trigger must stay compact ("More") so pill strip fits 380px width',
	);
	assert.ok(
		docsText.includes('FoundationModels') && docsText.includes('SwiftData'),
		'Must render fast framework filter pills',
	);
	assert.ok(
		docsText.includes('useEffect'),
		'Empty search must render Smart Home Feed instead of dead 0-results void',
	);

	setSidePaneTab('errors');
	const errorsTree = AppleDocsSidePane({ ctx: {} });
	assert.ok(evaluateTree(errorsTree));
	setSidePaneTab('docs');

	const statusEl = AppleDocsStatusChip({ ctx: {} });
	assert.ok(statusEl && statusEl.props);
});

test('resolveGeminiKeyStatus distinguishes detected, missing, stale backend, and offline', async () => {
	const { resolveGeminiKeyStatus } =
		await import('../../desktop/src/components/AppleDocsSettingsView.js');

	assert.equal(typeof resolveGeminiKeyStatus, 'function');

	const detected = resolveGeminiKeyStatus({
		apiLive: true,
		activeStats: { hasGeminiKey: true },
		polled: null,
	});
	assert.equal(detected.state, 'detected');
	assert.equal(detected.hasGeminiKey, true);
	assert.equal(detected.tone, 'good');

	const missing = resolveGeminiKeyStatus({
		apiLive: true,
		activeStats: { hasGeminiKey: false },
		polled: null,
	});
	assert.equal(missing.state, 'missing');
	assert.equal(missing.hasGeminiKey, false);
	assert.equal(missing.tone, 'muted');

	const stale = resolveGeminiKeyStatus({
		apiLive: true,
		activeStats: { symbolCount: 118255, semanticItemCount: 118255 },
		polled: null,
	});
	assert.equal(stale.state, 'stale-backend');
	assert.equal(stale.hasGeminiKey, false);
	assert.equal(stale.tone, 'warn');
	assert.ok(
		stale.label.includes('hermes gateway restart'),
		'Stale backend must tell user to restart gateway instead of blaming missing key',
	);

	const offline = resolveGeminiKeyStatus({
		apiLive: false,
		activeStats: { symbolCount: 118255 },
		polled: null,
	});
	assert.equal(offline.state, 'offline');
	assert.equal(offline.hasGeminiKey, false);
});

test('resolveDockSearchMode switches between semantic and lexical based on dockPrefs.semanticSearch', async () => {
	const { resolveDockSearchMode } =
		await import('../../desktop/src/views/panes/AppleDocsSidePane.js');

	assert.equal(typeof resolveDockSearchMode, 'function');
	assert.equal(resolveDockSearchMode({ semanticSearch: true }), 'semantic');
	assert.equal(resolveDockSearchMode({ semanticSearch: false }), 'lexical');
	assert.equal(resolveDockSearchMode({}), 'semantic');
	assert.equal(resolveDockSearchMode(null), 'semantic');
});

test('AppleDocsSidePane renders a Close Dock button in the top header', async () => {
	const { AppleDocsSidePane } =
		await import('../../desktop/src/views/panes/AppleDocsSidePane.js');

	function findTipLabels(node, out = [], depth = 0) {
		if (!node || typeof node !== 'object' || depth > 25) return out;
		if (typeof node.props?.label === 'string') out.push(node.props.label);
		if (typeof node.type === 'function') {
			const rendered = node.type(node.props || {});
			if (rendered) findTipLabels(rendered, out, depth + 1);
		}
		const ch = node.props?.children;
		if (Array.isArray(ch)) {
			for (const item of ch) findTipLabels(item, out, depth + 1);
		} else if (ch && typeof ch === 'object') {
			findTipLabels(ch, out, depth + 1);
		}
		return out;
	}

	const tree = AppleDocsSidePane({ ctx: {} });
	const tips = findTipLabels(tree);
	assert.ok(
		tips.some((l) => /close.*dock/i.test(l)),
		`Expected a Close Dock button tip in header, got: ${JSON.stringify(tips)}`,
	);
});
