/**
 * Apple Developer Documentation — 100% Pure Hermes Settings View
 *
 * Sleek 1-screen borderless control panel for Hermes Desktop:
 *  - Live iOS 27.4 SQLite FTS5 + Idiom RRF index health grid
 *  - Reactive Right Dock & DocC Reader preferences (ctx.storage)
 *  - Interactive 49-Framework coverage explorer that jumps straight to the Dock
 */

import { useEffect, useMemo, useState } from 'react';
import {
	Button,
	CopyButton,
	SearchField,
	SegmentedControl,
	StatusDot,
	Switch,
	useMutation,
	useQuery,
} from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import {
	PLATFORM_FILTER_OPTIONS,
	PLUGIN_ID,
	RESULT_LIMIT_OPTIONS,
} from '../data/constants.js';
import { FALLBACK_STATS } from '../data/fallbacks.js';
import { AppleDocsBrandMark } from './AppleDocsBrandMark.js';
import {
	fetchPluginStatus,
	fetchPluginVectorsStatus,
	triggerPluginVectorHydration,
} from '../services/search-service.js';
import {
	clearRecentSymbols,
	loadDockPrefs,
	loadRecentSymbols,
	resetDockPrefs,
	saveDockPrefs,
	subscribeDockPrefs,
	subscribeRecentSymbols,
} from '../services/dock-prefs-service.js';
import {
	requestDockFrameworkSearch,
	safeHaptic,
	safeNotify,
	safeOpenPane,
} from '../services/host-bridge.js';

export function resolveGeminiKeyStatus({ apiLive, activeStats, polled }) {
	const raw =
		typeof polled?.hasGeminiKey === 'boolean'
			? polled.hasGeminiKey
			: typeof activeStats?.hasGeminiKey === 'boolean'
				? activeStats.hasGeminiKey
				: null;
	if (raw === true) {
		return {
			state: 'detected',
			hasGeminiKey: true,
			tone: 'good',
			label:
				'GEMINI_API_KEY / GOOGLE_API_KEY detected in Hermes profile secrets',
			copyText: '/apple-docs vectors',
		};
	}
	if (raw === false) {
		return {
			state: 'missing',
			hasGeminiKey: false,
			tone: 'muted',
			label:
				'GEMINI_API_KEY (or GOOGLE_API_KEY) not set in Hermes profile (offline FTS5 + Idiom RRF remains active)',
			copyText: '/apple-docs vectors',
		};
	}
	if (apiLive) {
		return {
			state: 'stale-backend',
			hasGeminiKey: false,
			tone: 'warn',
			label:
				'Plugin backend updated — run hermes gateway restart to detect GEMINI_API_KEY',
			copyText: 'hermes gateway restart',
		};
	}
	return {
		state: 'offline',
		hasGeminiKey: false,
		tone: 'muted',
		label: 'Connect to a live Hermes gateway to verify GEMINI_API_KEY status',
		copyText: '/apple-docs vectors',
	};
}

function StatTile({ value, label }) {
	return jsxs('div', {
		className:
			'rounded-xl bg-(--ui-bg-input)/35 px-3.5 py-3 flex flex-col gap-0.5',
		children: [
			jsx('span', {
				className:
					'text-base font-semibold font-mono text-(--ui-text-primary) tracking-tight',
				children: value,
			}),
			jsx('span', {
				className:
					'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
				children: label,
			}),
		],
	});
}

export function AppleDocsSettingsView({ ctx }) {
	const [prefs, setPrefs] = useState(() => loadDockPrefs(ctx));
	const [recents, setRecents] = useState(() => loadRecentSymbols(ctx));
	const [fwFilter, setFwFilter] = useState('');

	useEffect(() => subscribeDockPrefs(setPrefs), []);
	useEffect(() => subscribeRecentSymbols(setRecents), []);

	const statusQuery = useQuery({
		queryKey: [PLUGIN_ID, 'status'],
		queryFn: ({ signal } = {}) => fetchPluginStatus(ctx, { signal }),
		staleTime: 10_000,
	});

	const [pollingHydration, setPollingHydration] = useState(false);

	const vectorsPollQuery = useQuery({
		queryKey: [PLUGIN_ID, 'vectors-status'],
		queryFn: ({ signal } = {}) => fetchPluginVectorsStatus(ctx, { signal }),
		enabled: pollingHydration,
		refetchInterval: pollingHydration ? 1200 : false,
	});

	const hydrateMutation = useMutation({
		mutationFn: async ({ force = false } = {}) => {
			setPollingHydration(true);
			const res = await triggerPluginVectorHydration(ctx, { force });
			return res;
		},
		onError: () => {
			setPollingHydration(false);
			safeNotify('Could not start 768-d vector download', 'error');
		},
	});

	const activeStats = statusQuery.data?.stats || FALLBACK_STATS;
	const apiLive = Boolean(statusQuery.data?.apiLive);
	const polled = vectorsPollQuery.data;
	const hydration =
		polled?.hydration ||
		hydrateMutation.data?.hydration ||
		activeStats.hydration ||
		null;
	const hydrationState = hydration?.state || 'idle';
	const isHydrating =
		hydrationState === 'downloading' ||
		hydrationState === 'verifying' ||
		hydrationState === 'importing';

	useEffect(() => {
		if (isHydrating && !pollingHydration) {
			setPollingHydration(true);
		} else if (
			pollingHydration &&
			(hydrationState === 'ready' || hydrationState === 'error')
		) {
			setPollingHydration(false);
			if (typeof statusQuery.refetch === 'function') {
				statusQuery.refetch();
			}
		}
	}, [isHydrating, pollingHydration, hydrationState]);

	const semanticCount = Number(
		polled?.semanticItemCount ??
			(hydrationState === 'ready' ? hydration?.importedCount : null) ??
			activeStats.semanticItemCount ??
			0,
	);
	const geminiKeyStatus = resolveGeminiKeyStatus({
		apiLive,
		activeStats,
		polled,
	});
	const hasGeminiKey = geminiKeyStatus.hasGeminiKey;
	const releaseSizeMb = Number(activeStats.vectorReleaseSizeMb || 261.2);
	const symbolCount = activeStats.symbolCount || FALLBACK_STATS.symbolCount;
	const frameworkCount =
		activeStats.frameworkCount || FALLBACK_STATS.frameworkCount;
	const semanticEnabled = prefs.semanticSearch !== false;
	const isVectorActive = semanticEnabled && semanticCount > 0 && hasGeminiKey;
	const latencyLabel = isVectorActive
		? '768-d RRF'
		: typeof activeStats.latencyMs === 'number' && activeStats.latencyMs > 0
			? `${activeStats.latencyMs} ms`
			: '<5 ms';

	const frameworks = useMemo(() => {
		const raw = Array.isArray(activeStats.frameworks)
			? activeStats.frameworks
			: FALLBACK_STATS.frameworks;
		const needle = fwFilter.trim().toLowerCase();
		if (!needle) return raw;
		return raw.filter((f) =>
			String(f.name || '')
				.toLowerCase()
				.includes(needle),
		);
	}, [activeStats.frameworks, fwFilter]);

	const updatePref = (field, value) => {
		safeHaptic('tap');
		const next = { ...prefs, [field]: value };
		setPrefs(next);
		saveDockPrefs(ctx, next);
	};

	const handleReset = () => {
		safeHaptic('tap');
		const clean = resetDockPrefs(ctx);
		setPrefs(clean);
		safeNotify('Reset Apple Docs preferences to defaults', 'info');
	};

	const handleClearRecents = () => {
		safeHaptic('tap');
		clearRecentSymbols(ctx);
		setRecents([]);
		safeNotify('Cleared recent Apple Docs history', 'info');
	};

	const handleJumpFramework = (fwName) => {
		safeHaptic('tap');
		requestDockFrameworkSearch(fwName, '');
		safeOpenPane('inspector-pane', { leaveOverlay: true });
	};

	return jsxs('div', {
		className:
			'max-w-[760px] mx-auto px-6 py-6 pb-14 flex flex-col gap-6 text-(--ui-text-primary)',
		children: [
			// Identity Header
			jsxs('div', {
				className: 'flex items-start justify-between gap-4 flex-wrap',
				children: [
					jsxs('div', {
						className: 'flex items-center gap-3 min-w-0',
						children: [
							jsx(AppleDocsBrandMark, { size: 32 }),
							jsxs('div', {
								className: 'flex flex-col gap-0.5 min-w-0',
								children: [
									jsxs('div', {
										className: 'flex items-center gap-2 flex-wrap',
										children: [
											jsx('h1', {
												className: 'text-base font-semibold tracking-tight m-0',
												children: 'Apple Developer Documentation',
											}),
											jsx('span', {
												className:
													'text-[10px] font-mono px-2 py-0.5 rounded-full bg-(--ui-bg-input)/55 text-(--ui-text-tertiary)',
												children: `v${activeStats.version || '1.2.0'}`,
											}),
										],
									}),
									jsxs('div', {
										className:
											'flex items-center gap-1.5 text-xs text-(--ui-text-secondary)',
										children: [
											jsx(StatusDot, {
												tone: apiLive ? 'good' : 'muted',
											}),
											jsx('span', {
												children: apiLive
													? 'Pure-Python SQLite FTS5 + Idiom RRF active'
													: 'Offline iOS 27.4 corpus ready',
											}),
										],
									}),
								],
							}),
						],
					}),
					jsx(Button, {
						size: 'sm',
						variant: 'secondary',
						onClick: () => {
							safeHaptic('tap');
							safeOpenPane('inspector-pane', { leaveOverlay: true });
						},
						children: 'Open Apple Docs Dock',
					}),
				],
			}),

			// 4-Tile Borderless Index Stats Grid
			jsxs('div', {
				className: 'grid grid-cols-2 sm:grid-cols-4 gap-2.5',
				children: [
					jsx(StatTile, {
						value: symbolCount.toLocaleString(),
						label: 'iOS 27.4 Symbols',
					}),
					jsx(StatTile, {
						value: String(frameworkCount),
						label: 'Frameworks',
					}),
					jsx(StatTile, {
						value: '23,602',
						label: 'DocC Abstracts',
					}),
					jsx(StatTile, {
						value: latencyLabel,
						label: !semanticEnabled
							? 'FTS5 Lexical'
							: isVectorActive
								? 'Gemini Embedding 2'
								: 'FTS5 + Idiom RRF',
					}),
				],
			}),

			// 768-d Dense Semantic Vectors (GitHub Release Hydration + Hermes Profile Secret Status)
			jsxs('div', {
				className: 'flex flex-col gap-2',
				children: [
					jsx('div', {
						className: 'px-1',
						children: jsx('span', {
							className:
								'text-[10.5px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
							children: '768-d Semantic Vectors (Gemini Embedding 2)',
						}),
					}),
					jsxs('div', {
						className:
							'rounded-2xl bg-(--ui-bg-input)/25 px-4 py-3.5 flex flex-col gap-3',
						children: [
							jsxs('div', {
								className: 'flex items-center justify-between gap-4',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5 min-w-0',
										children: [
											jsx('span', {
												className:
													'text-xs font-medium text-(--ui-text-primary)',
												children: 'Enable Semantic Search',
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children: semanticEnabled
													? 'Fuses 768-d Gemini Embedding 2 vectors + Cross-Framework Idiom RRF with FTS5.'
													: 'Lexical FTS5 keyword search only (instant <5 ms, zero Gemini API calls).',
											}),
										],
									}),
									jsx(Switch, {
										checked: semanticEnabled,
										onCheckedChange: (checked) =>
											updatePref('semanticSearch', Boolean(checked)),
									}),
								],
							}),
							jsxs('div', {
								className: 'flex items-center justify-between gap-3 flex-wrap',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5 min-w-0',
										children: [
											jsxs('div', {
												className: 'flex items-center gap-1.5',
												children: [
													jsx(StatusDot, {
														tone:
															semanticCount > 0
																? 'good'
																: isHydrating
																	? 'warn'
																	: 'muted',
													}),
													jsx('span', {
														className:
															'text-xs font-medium text-(--ui-text-primary)',
														children:
															semanticCount > 0
																? `${semanticCount.toLocaleString()} vectors hydrated (768-d)`
																: isHydrating
																	? hydrationState === 'verifying'
																		? 'Verifying SHA-256 checksum…'
																		: hydrationState === 'importing'
																			? 'Importing 118,255 vectors into SQLite…'
																			: `Downloading ${Number(hydration?.percent || 0).toFixed(1)}% · ${(Number(hydration?.downloadedBytes || 0) / (1024 * 1024)).toFixed(1)} / ${releaseSizeMb} MB`
																	: `Optional 768-d vector layer (${releaseSizeMb} MB GitHub Release)`,
													}),
												],
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children:
													semanticCount > 0
														? 'Fuses 768-d Gemini Embedding 2 cosine similarity with Cross-Framework Idioms and FTS5 BM25.'
														: 'Streams in 8 MiB HTTP Range chunks, verifies pinned SHA-256, and hydrates profile apple-docs.db.',
											}),
										],
									}),
									semanticCount > 0
										? jsx(Button, {
												size: 'xs',
												variant: 'ghost',
												disabled: isHydrating || hydrateMutation.isPending,
												onClick: () => {
													safeHaptic('tap');
													hydrateMutation.mutate({ force: true });
												},
												children: 'Re-download',
											})
										: jsx(Button, {
												size: 'xs',
												variant: 'secondary',
												disabled: isHydrating || hydrateMutation.isPending,
												onClick: () => {
													safeHaptic('tap');
													hydrateMutation.mutate({ force: false });
												},
												children: isHydrating
													? 'Downloading…'
													: 'Download 768-d Vectors',
											}),
								],
							}),

							isHydrating
								? jsx('div', {
										className:
											'w-full h-1.5 rounded-full bg-(--ui-bg-input)/60 overflow-hidden',
										children: jsx('div', {
											className:
												'h-full bg-(--ui-accent) transition-all duration-300',
											style: {
												width: `${Math.max(4, Math.min(100, Number(hydration?.percent || 4)))}%`,
											},
										}),
									})
								: null,

							hydrationState === 'error' && hydration?.error
								? jsx('div', {
										className: 'text-[11px] text-(--ui-accent)',
										children: `Download error: ${hydration.error}`,
									})
								: null,

							jsxs('div', {
								className: 'flex items-center justify-between gap-3 flex-wrap',
								children: [
									jsxs('div', {
										className: 'flex items-center gap-1.5 min-w-0',
										children: [
											jsx(StatusDot, {
												tone: geminiKeyStatus.tone,
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-secondary)',
												children: geminiKeyStatus.label,
											}),
										],
									}),
									jsx(CopyButton, {
										text: geminiKeyStatus.copyText,
									}),
								],
							}),
						],
					}),
				],
			}),

			// Dock & Reader Preferences
			jsxs('div', {
				className: 'flex flex-col gap-2',
				children: [
					jsxs('div', {
						className: 'flex items-center justify-between px-1',
						children: [
							jsx('span', {
								className:
									'text-[10.5px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
								children: 'Dock & Reader Preferences',
							}),
							jsx('button', {
								type: 'button',
								onClick: handleReset,
								className:
									'text-[11px] text-(--ui-text-tertiary) hover:text-(--ui-text-primary) transition-colors cursor-pointer bg-transparent border-0 p-0',
								children: 'Reset defaults',
							}),
						],
					}),
					jsxs('div', {
						className:
							'rounded-2xl bg-(--ui-bg-input)/25 px-4 py-3.5 flex flex-col gap-4',
						children: [
							// Default Platform Filter
							jsxs('div', {
								className: 'flex flex-col gap-1.5',
								children: [
									jsx('div', {
										className: 'text-xs font-medium text-(--ui-text-primary)',
										children: 'Default Platform Scope',
									}),
									jsxs('div', {
										className: 'flex items-center gap-1.5 flex-wrap',
										children: PLATFORM_FILTER_OPTIONS.map((opt) => {
											const active = prefs.defaultPlatform === opt.id;
											return jsx(
												'button',
												{
													type: 'button',
													onClick: () => updatePref('defaultPlatform', opt.id),
													className: active
														? 'rounded-full px-3 py-1 text-xs font-medium bg-(--ui-accent)/15 text-(--ui-accent) transition-colors cursor-pointer border-0'
														: 'rounded-full px-3 py-1 text-xs bg-(--ui-bg-input)/50 text-(--ui-text-secondary) hover:text-(--ui-text-primary) hover:bg-(--ui-control-hover-background)/60 transition-colors cursor-pointer border-0',
													children: opt.label,
												},
												opt.id || 'all',
											);
										}),
									}),
								],
							}),

							// Live Apple DocC CDN Enrichment
							jsxs('div', {
								className: 'flex items-center justify-between gap-4',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5 min-w-0',
										children: [
											jsx('span', {
												className:
													'text-xs font-medium text-(--ui-text-primary)',
												children: 'Live Apple DocC Enrichment',
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children:
													'Fetch full Swift 6 declarations and related topics from developer.apple.com when inspecting a symbol.',
											}),
										],
									}),
									jsx(Switch, {
										checked: Boolean(prefs.liveEnrichment),
										onCheckedChange: (checked) =>
											updatePref('liveEnrichment', Boolean(checked)),
									}),
								],
							}),

							// Max Results + Recent History
							jsxs('div', {
								className: 'flex items-center justify-between gap-4 flex-wrap',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5',
										children: [
											jsx('span', {
												className:
													'text-xs font-medium text-(--ui-text-primary)',
												children: 'Results Per Search',
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children: 'Maximum rows shown in the right dock list.',
											}),
										],
									}),
									jsx(SegmentedControl, {
										value: String(prefs.maxResults || 20),
										onChange: (val) => updatePref('maxResults', Number(val)),
										options: RESULT_LIMIT_OPTIONS,
									}),
								],
							}),

							// Recent Lookups + Compiler Hook CLI
							jsxs('div', {
								className: 'flex items-center justify-between gap-4 flex-wrap',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5',
										children: [
											jsx('span', {
												className:
													'text-xs font-medium text-(--ui-text-primary)',
												children: 'Recent Symbol History',
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children: `${recents.length} recent symbol${recents.length === 1 ? '' : 's'} saved in this profile.`,
											}),
										],
									}),
									jsx(Button, {
										size: 'xs',
										variant: 'ghost',
										disabled: recents.length === 0,
										onClick: handleClearRecents,
										children: 'Clear Recent',
									}),
								],
							}),

							jsxs('div', {
								className: 'flex items-center justify-between gap-3 flex-wrap',
								children: [
									jsxs('div', {
										className: 'flex flex-col gap-0.5 min-w-0',
										children: [
											jsx('span', {
												className:
													'text-xs font-medium text-(--ui-text-primary)',
												children: 'Automatic Xcode Build Hook',
											}),
											jsx('span', {
												className: 'text-[11px] text-(--ui-text-tertiary)',
												children:
													'Grounds failed swift build / xcodebuild terminal runs automatically via compiler_grounding.',
											}),
										],
									}),
									jsx(CopyButton, {
										text: 'hermes plugins config apple-doc-plugin',
									}),
								],
							}),
						],
					}),
				],
			}),

			// 49-Framework Coverage Explorer
			jsxs('div', {
				className: 'flex flex-col gap-2.5',
				children: [
					jsxs('div', {
						className: 'flex items-center justify-between gap-3 flex-wrap px-1',
						children: [
							jsx('span', {
								className:
									'text-[10.5px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
								children: `Indexed Frameworks (${frameworks.length}) — Click to Browse in Dock`,
							}),
							jsx('div', {
								className: 'w-48',
								children: jsx(SearchField, {
									value: fwFilter,
									onChange: (e) =>
										setFwFilter(
											typeof e === 'string' ? e : (e?.target?.value ?? ''),
										),
									placeholder: 'Filter frameworks…',
								}),
							}),
						],
					}),
					jsxs('div', {
						className: 'grid grid-cols-2 sm:grid-cols-3 gap-1.5',
						children: frameworks.map((fw) =>
							jsxs(
								'button',
								{
									type: 'button',
									onClick: () => handleJumpFramework(fw.name),
									className:
										'group rounded-xl bg-(--ui-bg-input)/25 hover:bg-(--ui-control-hover-background)/65 px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer border-0',
									children: [
										jsx('span', {
											className:
												'text-xs font-medium text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors truncate',
											children: fw.name,
										}),
										jsx('span', {
											className:
												'text-[10.5px] font-mono text-(--ui-text-tertiary) shrink-0',
											children: Number(fw.symbolCount || 0).toLocaleString(),
										}),
									],
								},
								fw.name,
							),
						),
					}),
				],
			}),
		],
	});
}
