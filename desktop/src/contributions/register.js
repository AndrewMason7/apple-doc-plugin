/**
 * Apple Developer Documentation Studio — Contributions Registrar
 */

import {
	PALETTE_AREA,
	PANES_AREA,
	ROUTES_AREA,
	SETTINGS_PLUGINS_AREA,
	SIDEBAR_NAV_AREA,
	STATUSBAR_AREAS,
	TRANSCRIPT_DIRECTIVE_AREA,
} from '@hermes/plugin-sdk';
import { jsx } from 'react/jsx-runtime';
import { SEMANTIC_ROUTE, STUDIO_ROUTE } from '../data/constants.js';
import { AppleDocsStudioPage } from '../views/studio/AppleDocsStudioPage.js';
import { AppleDocsSemanticPage } from '../views/settings/AppleDocsSemanticPage.js';
import { AppleDocsSidePane } from '../views/panes/AppleDocsSidePane.js';
import { AppleDocsCompilerPane } from '../views/panes/AppleDocsCompilerPane.js';
import { AppleDocsStatusChip } from '../views/status/AppleDocsStatusChip.js';
import { InlineAppleDocCard } from '../components/InlineAppleDocCard.js';
import {
	safeNavigate,
	safeOpenPane,
	sendDemoCommandInChat,
} from '../services/host-bridge.js';
import { clearSemanticConfigListeners } from '../services/semantic-config-service.js';

function runDisposers(disposers) {
	clearSemanticConfigListeners();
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
				title: 'Apple Docs: Semantic Search',
				icon: 'sparkle',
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

	if (typeof ctx?.registerMany === 'function') {
		try {
			const disposeMany = ctx.registerMany(filteredEntries);
			if (typeof disposeMany === 'function') {
				disposers.push(disposeMany);
			}
		} catch (err) {
			runDisposers(disposers);
			throw err;
		}
		return () => runDisposers(disposers);
	}

	if (typeof ctx?.register === 'function') {
		try {
			for (const entry of filteredEntries) {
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
		{
			id: 'studio-route',
			area: ROUTES_AREA,
			data: { path: STUDIO_ROUTE },
			render: () => jsx(AppleDocsStudioPage, { ctx }),
		},
		{
			id: 'semantic-route',
			area: ROUTES_AREA,
			data: { path: SEMANTIC_ROUTE },
			render: () => jsx(AppleDocsSemanticPage, { ctx }),
		},
		...(hasSettingsPageApi
			? []
			: [
					{
						id: 'semantic-settings',
						area: settingsArea,
						title: 'Apple Docs: Semantic Search',
						data: { icon: 'sparkle' },
						render: () => jsx(AppleDocsSemanticPage, { ctx, inSettings: true }),
					},
				]),
		{
			// Route-agnostic sidebar entry: `data.path` navigates to /apple-docs
			// when clicked, without gating visibility to a single route.
			id: 'sidebar-nav',
			area: SIDEBAR_NAV_AREA,
			order: 62,
			data: {
				path: STUDIO_ROUTE,
				label: 'Apple Docs',
				codicon: 'book',
			},
		},
		{
			id: 'inspector-pane',
			area: PANES_AREA,
			title: 'Apple Docs',
			data: {
				placement: 'right',
				width: '380px',
				dock: {
					pane: 'workspace',
					pos: 'right',
				},
			},
			render: () => jsx(AppleDocsSidePane, { ctx }),
		},
		{
			// Second pane: keeps Close as a dismiss instead of disabling the
			// entire plugin when the user closes one pane.
			id: 'compiler-pane',
			area: PANES_AREA,
			title: 'Apple Docs: Xcode Errors',
			data: {
				placement: 'right',
				width: '360px',
				dock: {
					pane: 'workspace',
					pos: 'right',
				},
			},
			render: () => jsx(AppleDocsCompilerPane, { ctx }),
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
					if (!safeOpenPane('inspector-pane')) {
						safeNavigate(STUDIO_ROUTE);
					}
				},
			},
		},
		{
			id: 'palette-semantic-config',
			area: PALETTE_AREA,
			data: {
				id: 'apple-docs.configure-semantic',
				label: 'Apple Docs: Configure Semantic Search & Embeddings',
				keywords: [
					'apple',
					'semantic',
					'search',
					'embeddings',
					'gemini',
					'gguf',
					'vector',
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
					if (!safeOpenPane('compiler-pane')) {
						safeNavigate(STUDIO_ROUTE);
					}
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
