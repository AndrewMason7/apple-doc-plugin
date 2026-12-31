/**
 * Apple Developer Documentation Studio — Contributions Registrar
 */

import {
	PALETTE_AREA,
	PANES_AREA,
	SETTINGS_PLUGINS_AREA,
	STATUSBAR_AREAS,
	TRANSCRIPT_DIRECTIVE_AREA,
} from '@hermes/plugin-sdk';
import { jsx } from 'react/jsx-runtime';
import { SEMANTIC_ROUTE } from '../data/constants.js';
import { AppleDocsSemanticPage } from '../views/settings/AppleDocsSemanticPage.js';
import { AppleDocsSidePane } from '../views/panes/AppleDocsSidePane.js';
import { AppleDocsStatusChip } from '../views/status/AppleDocsStatusChip.js';
import { InlineAppleDocCard } from '../components/InlineAppleDocCard.js';
import {
	clearSidePaneTabListeners,
	registerPaneController,
	safeNavigate,
	safeOpenPane,
	sendDemoCommandInChat,
	setSidePaneTab,
} from '../services/host-bridge.js';
import {
	clearDockPrefsListeners,
	loadDockOpenState,
	saveDockOpenState,
} from '../services/dock-prefs-service.js';

function runDisposers(disposers) {
	clearDockPrefsListeners();
	clearSidePaneTabListeners();
	for (const dispose of disposers) {
		try {
			if (typeof dispose === 'function') dispose();
		} catch (err) {
			console.warn('[apple-doc-plugin] failed to dispose contribution:', err);
		}
	}
}

export function registerContributions(ctx, entries) {
	const disposers = [];
	const hasSettingsPageApi = typeof ctx?.registerSettingsPage === 'function';

	if (hasSettingsPageApi) {
		try {
			const disposeSettings = ctx.registerSettingsPage({
				id: 'semantic-search',
				title: 'Apple Docs',
				icon: 'book',
				order: 10,
				render: () => jsx(AppleDocsSemanticPage, { ctx, inSettings: true }),
			});
			if (typeof disposeSettings === 'function') {
				disposers.push(disposeSettings);
			}
		} catch (err) {
			console.warn('[apple-doc-plugin] failed to register settings page:', err);
		}
	}

	const filteredEntries = hasSettingsPageApi
		? entries.filter((entry) => entry.id !== 'semantic-settings')
		: entries;

	const paneEntry = filteredEntries.find(
		(entry) => entry.id === 'inspector-pane',
	);
	const remainingEntries = paneEntry
		? filteredEntries.filter((entry) => entry.id !== 'inspector-pane')
		: filteredEntries;

	const mountPaneEntry = (entry) => {
		if (typeof ctx?.register === 'function') {
			return ctx.register(entry);
		}
		if (typeof ctx?.registerMany === 'function') {
			return ctx.registerMany([entry]);
		}
		return null;
	};

	if (paneEntry) {
		let activePaneDisposer = null;
		const openPane = ({ persist = true } = {}) => {
			if (persist) saveDockOpenState(ctx, true);
			if (activePaneDisposer) return;
			try {
				const d = mountPaneEntry(paneEntry);
				activePaneDisposer = typeof d === 'function' ? d : () => {};
			} catch (err) {
				console.warn('[apple-doc-plugin] failed to open dock pane:', err);
			}
		};
		const closePane = ({ persist = true } = {}) => {
			if (persist) saveDockOpenState(ctx, false);
			const d = activePaneDisposer;
			activePaneDisposer = null;
			if (typeof d === 'function') {
				try {
					d();
				} catch (err) {
					console.warn('[apple-doc-plugin] failed to close dock pane:', err);
				}
			}
		};
		if (loadDockOpenState(ctx)) {
			openPane({ persist: false });
		}
		const unregisterController = registerPaneController('inspector-pane', {
			open: () => openPane({ persist: true }),
			close: () => closePane({ persist: true }),
		});
		disposers.push(() => {
			unregisterController();
			closePane({ persist: false });
		});
	}

	if (typeof ctx?.registerMany === 'function') {
		try {
			if (remainingEntries.length > 0) {
				const disposeMany = ctx.registerMany(remainingEntries);
				if (typeof disposeMany === 'function') {
					disposers.push(disposeMany);
				}
			}
		} catch (err) {
			runDisposers(disposers);
			throw err;
		}
		return () => runDisposers(disposers);
	}

	if (typeof ctx?.register === 'function') {
		try {
			for (const entry of remainingEntries) {
				try {
					const dispose = ctx.register(entry);
					if (typeof dispose === 'function') disposers.push(dispose);
				} catch (err) {
					console.warn(
						`[apple-doc-plugin] failed to register contribution ${entry.id}:`,
						err,
					);
				}
			}
		} catch (err) {
			runDisposers(disposers);
			throw err;
		}
		return () => runDisposers(disposers);
	}

	return () => runDisposers(disposers);
}

export function buildContributions(ctx) {
	const statusbarArea =
		(STATUSBAR_AREAS && STATUSBAR_AREAS.right) || 'statusBar.right';
	const settingsArea = SETTINGS_PLUGINS_AREA || 'settings.plugins';
	const hasSettingsPageApi = typeof ctx?.registerSettingsPage === 'function';

	const entries = [
		...(hasSettingsPageApi
			? []
			: [
					{
						id: 'semantic-settings',
						area: settingsArea,
						title: 'Apple Docs',
						data: { icon: 'book' },
						render: () => jsx(AppleDocsSemanticPage, { ctx, inSettings: true }),
					},
				]),
		{
			id: 'inspector-pane',
			area: PANES_AREA,
			title: 'Apple Docs',
			data: {
				placement: 'right',
				width: '380px',
				collapsible: true,
			},
			render: () => jsx(AppleDocsSidePane, { ctx }),
		},
		{
			id: 'inline-directive',
			area: TRANSCRIPT_DIRECTIVE_AREA,
			data: {
				name: 'apple-doc',
				render: (props) =>
					jsx(InlineAppleDocCard, {
						ctx,
						attrs: props?.attrs || {},
						sessionId: props?.sessionId,
						streaming: props?.streaming,
					}),
			},
		},
		{
			id: 'statusbar-chip',
			area: statusbarArea,
			order: 118,
			render: () => jsx(AppleDocsStatusChip, { ctx }),
		},
		{
			id: 'palette-open',
			area: PALETTE_AREA,
			data: {
				id: 'apple-docs.open-studio',
				label: 'Apple Docs: Open Documentation (Side Pane)',
				keywords: [
					'apple',
					'swift',
					'swiftui',
					'ios',
					'macos',
					'docc',
					'xcode',
					'documentation',
					'side',
					'pane',
				],
				run: () => {
					setSidePaneTab('docs');
					safeOpenPane('inspector-pane');
				},
			},
		},
		{
			id: 'palette-semantic-config',
			area: PALETTE_AREA,
			data: {
				id: 'apple-docs.configure-semantic',
				label: 'Apple Docs: Settings & Index Overview',
				keywords: [
					'apple',
					'docs',
					'search',
					'frameworks',
					'platform',
					'ios',
					'config',
					'settings',
				],
				run: () => safeNavigate(SEMANTIC_ROUTE),
			},
		},
		{
			id: 'palette-compiler',
			area: PALETTE_AREA,
			data: {
				id: 'apple-docs.open-compiler',
				label: 'Apple Docs: Open Xcode Error Hook (Side Pane)',
				keywords: [
					'apple',
					'xcode',
					'swift',
					'error',
					'build',
					'deprecated',
					'compiler',
				],
				run: () => {
					setSidePaneTab('errors');
					safeOpenPane('inspector-pane');
				},
			},
		},
		{
			id: 'palette-demo',
			area: PALETTE_AREA,
			data: {
				id: 'apple-docs.run-demo',
				label: 'Apple Docs: Load /apple-docs demo Showcase in Chat',
				keywords: ['apple', 'demo', 'showcase', 'benchmark', 'swiftui'],
				run: () => sendDemoCommandInChat(ctx),
			},
		},
	];
	return entries;
}
