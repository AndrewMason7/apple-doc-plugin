import test from 'node:test';
import assert from 'node:assert/strict';
import './mock-sdk-loader.js';

test('views, panes, and statusbar chip export valid React components and helpers', async () => {
	const { AppleDocsSemanticPage } =
		await import('../../desktop/src/views/settings/AppleDocsSemanticPage.js');
	const { AppleDocsSidePane } =
		await import('../../desktop/src/views/panes/AppleDocsSidePane.js');
	const { CompactCompilerLab } =
		await import('../../desktop/src/views/panes/AppleDocsCompilerPane.js');
	const { AppleDocsStatusChip, formatCompactCount } =
		await import('../../desktop/src/views/status/AppleDocsStatusChip.js');
	const { setSidePaneTab } =
		await import('../../desktop/src/services/host-bridge.js');

	assert.equal(typeof AppleDocsSemanticPage, 'function');
	assert.equal(typeof AppleDocsSidePane, 'function');
	assert.equal(typeof CompactCompilerLab, 'function');
	assert.equal(typeof AppleDocsStatusChip, 'function');

	assert.equal(formatCompactCount(118255), '118.3k');
	assert.equal(formatCompactCount(500), '500');

	// Render settings page
	const settingsEl = AppleDocsSemanticPage({ ctx: {}, inSettings: true });
	assert.ok(settingsEl && settingsEl.props);

	// Render side pane (Docs tab and Xcode Errors tab)
	setSidePaneTab('docs');
	const sideEl = AppleDocsSidePane({ ctx: {} });
	assert.ok(sideEl && sideEl.props);

	setSidePaneTab('errors');
	const sideErrorsEl = AppleDocsSidePane({ ctx: {} });
	assert.ok(sideErrorsEl && sideErrorsEl.props);
	setSidePaneTab('docs');

	// Render compact compiler lab
	const compilerEl = CompactCompilerLab({ ctx: {} });
	assert.ok(compilerEl && compilerEl.props);

	// Render status chip
	const statusEl = AppleDocsStatusChip({ ctx: {} });
	assert.ok(statusEl && statusEl.props);
});
