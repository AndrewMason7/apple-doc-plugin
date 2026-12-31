import { useEffect, useMemo, useState } from 'react';
import {
	Button,
	Codicon,
	EmptyState,
	ScrollArea,
	SearchField,
	SegmentedControl,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Tip,
	useQuery,
} from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import {
	PLUGIN_ID,
	QUICK_PILL_FRAMEWORKS,
	SEMANTIC_ROUTE,
} from '../../data/constants.js';
import { FALLBACK_STATS } from '../../data/fallbacks.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { AppleDocsBrandMark } from '../../components/AppleDocsBrandMark.js';
import { DocsHomeFeed } from '../../components/DocsHomeFeed.js';
import { SymbolInspectorDetail } from '../../components/SymbolInspectorDetail.js';
import { CompactCompilerLab } from './AppleDocsCompilerPane.js';
import {
	fetchPluginDoc,
	fetchPluginSearch,
	localSearchFallback,
} from '../../services/search-service.js';
import {
	clearRecentSymbols,
	loadDockPrefs,
	loadRecentSymbols,
	recordRecentSymbol,
	subscribeDockPrefs,
	subscribeRecentSymbols,
} from '../../services/dock-prefs-service.js';
import {
	formatAppleRef,
	getSidePaneTab,
	insertIntoChatComposer,
	isSafeAppleDocPath,
	safeClosePane,
	safeHaptic,
	safeNavigate,
	safeOpenExternal,
	setSidePaneTab,
	subscribeDockSearchIntent,
	subscribeSidePaneTab,
} from '../../services/host-bridge.js';

const PINNED_SET = new Set(QUICK_PILL_FRAMEWORKS.filter(Boolean));
const MORE_FRAMEWORKS = FALLBACK_STATS.frameworks
	.map((f) => f.name)
	.filter((name) => !PINNED_SET.has(name))
	.sort((a, b) => a.localeCompare(b));

export function resolveDockSearchMode(dockPrefs) {
	return dockPrefs && dockPrefs.semanticSearch === false
		? 'lexical'
		: 'semantic';
}

export function AppleDocsSidePane({ ctx }) {
	const [activeTab, setActiveTab] = useState(() => getSidePaneTab());
	const [q, setQ] = useState('');
	const [framework, setFramework] = useState('');
	const [selectedSymbol, setSelectedSymbol] = useState(null);
	const [dockPrefs, setDockPrefs] = useState(() => loadDockPrefs(ctx));
	const [recentSymbols, setRecentSymbols] = useState(() =>
		loadRecentSymbols(ctx),
	);

	useEffect(() => subscribeSidePaneTab(setActiveTab), []);
	useEffect(() => subscribeDockPrefs(setDockPrefs), []);
	useEffect(() => subscribeRecentSymbols(setRecentSymbols), []);
	useEffect(
		() =>
			subscribeDockSearchIntent(({ framework: nextFw, query: nextQ }) => {
				setSelectedSymbol(null);
				setFramework(nextFw || '');
				setQ(nextQ || '');
				setActiveTab('docs');
			}),
		[],
	);

	const handleTabChange = (nextTab) => {
		const normalized = nextTab === 'errors' ? 'errors' : 'docs';
		setActiveTab(normalized);
		setSidePaneTab(normalized);
	};

	const openSymbolDetail = (sym) => {
		if (!sym) return;
		recordRecentSymbol(ctx, sym);
		setSelectedSymbol(sym);
	};

	const handleInspectFinding = ({ query, framework: fw } = {}) => {
		setSelectedSymbol(null);
		if (typeof query === 'string') setQ(query);
		if (typeof fw === 'string') setFramework(fw);
		handleTabChange('docs');
	};

	const handleSelectTopic = (topic) => {
		if (!topic) return;
		if (topic.path && isSafeAppleDocPath(topic.path)) {
			openSymbolDetail({
				id: topic.path,
				title: topic.title,
				framework: topic.framework || selectedSymbol?.framework || 'SwiftUI',
				kind: 'symbol',
				path: topic.path,
				abstract: topic.abstract || '',
			});
			return;
		}
		setSelectedSymbol(null);
		setQ(topic.title || '');
	};

	const debouncedQ = useDebouncedValue(q, 160, ctx);
	const targetQ = debouncedQ.trim();
	const hasQuery = Boolean(targetQ || framework);
	const resultLimit = dockPrefs.maxResults || 20;
	const activePlatform = dockPrefs.defaultPlatform || '';
	const searchMode = resolveDockSearchMode(dockPrefs);
	const isMoreFramework = Boolean(framework && !PINNED_SET.has(framework));

	const searchQuery = useQuery({
		queryKey: [
			PLUGIN_ID,
			'search',
			targetQ,
			framework,
			activePlatform,
			searchMode,
			resultLimit,
		],
		queryFn: ({ signal } = {}) =>
			fetchPluginSearch(ctx, {
				q: targetQ,
				framework,
				platform: activePlatform,
				mode: searchMode,
				limit: resultLimit,
				signal,
			}),
		enabled: hasQuery,
		staleTime: 15_000,
		placeholderData: (prev) => prev,
	});

	const docQuery = useQuery({
		queryKey: [
			PLUGIN_ID,
			'doc',
			selectedSymbol?.path || '',
			selectedSymbol?.framework || '',
			dockPrefs.liveEnrichment,
		],
		queryFn: ({ signal } = {}) =>
			fetchPluginDoc(ctx, {
				path: selectedSymbol?.path,
				framework: selectedSymbol?.framework,
				live: dockPrefs.liveEnrichment,
				signal,
			}),
		enabled: Boolean(selectedSymbol && selectedSymbol.path),
		staleTime: 60_000,
	});

	const searching = searchQuery.isFetching;
	const latencyMs = searchQuery.data?.data?.latencyMs;
	const activeSearchMode = searchQuery.data?.data?.mode || '';
	const items = useMemo(() => {
		if (!hasQuery) return [];
		if (Array.isArray(searchQuery.data?.data?.results)) {
			return searchQuery.data.data.results;
		}
		if (searchQuery.isError) {
			return localSearchFallback(targetQ, framework).results;
		}
		return [];
	}, [hasQuery, searchQuery.data, searchQuery.isError, targetQ, framework]);

	const liveDoc = selectedSymbol ? docQuery.data || null : null;
	const loadingDoc = docQuery.isFetching;
	const selectedRef = selectedSymbol
		? formatAppleRef(selectedSymbol.framework, selectedSymbol.title)
		: '';
	const selectedUrl =
		selectedSymbol && isSafeAppleDocPath(selectedSymbol.path)
			? `https://developer.apple.com${selectedSymbol.path}`
			: 'https://developer.apple.com/documentation/';

	return jsxs('div', {
		className:
			'h-full w-full flex flex-col overflow-hidden bg-(--ui-bg-primary) text-(--ui-text-primary)',
		children: [
			// Single quiet top chrome bar
			jsxs('div', {
				className:
					'px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0',
				children: [
					jsxs('div', {
						className: 'flex items-center gap-2 min-w-0',
						children: [
							jsx(AppleDocsBrandMark, { size: 17 }),
							jsx('span', {
								className: 'text-xs font-semibold truncate',
								children: 'Apple Docs',
							}),
							activePlatform
								? jsx('span', {
										className:
											'text-[9.5px] px-1.5 py-0.5 rounded-full bg-(--ui-bg-input)/55 text-(--ui-text-tertiary) shrink-0',
										children: activePlatform,
									})
								: null,
						],
					}),
					jsxs('div', {
						className: 'flex items-center gap-1 shrink-0',
						children: [
							jsx(SegmentedControl, {
								value: activeTab,
								onChange: handleTabChange,
								options: [
									{ id: 'docs', label: 'Docs' },
									{ id: 'errors', label: 'Diagnose' },
								],
							}),
							jsx(Tip, {
								label: 'Apple Docs Settings',
								children: jsx(Button, {
									size: 'xs',
									variant: 'ghost',
									onClick: () => {
										safeHaptic('tap');
										safeNavigate(SEMANTIC_ROUTE);
									},
									children: jsx(Codicon, {
										name: 'gear',
										style: { fontSize: '12px' },
									}),
								}),
							}),
							jsx(Tip, {
								label: 'Close Apple Docs Dock',
								children: jsx(Button, {
									size: 'xs',
									variant: 'ghost',
									onClick: () => {
										safeHaptic('tap');
										safeClosePane('inspector-pane');
									},
									children: jsx(Codicon, {
										name: 'close',
										style: { fontSize: '12px' },
									}),
								}),
							}),
						],
					}),
				],
			}),

			activeTab === 'errors'
				? jsx('div', {
						className:
							'flex-1 min-h-0 flex flex-col overflow-hidden px-3 pb-3 pt-1',
						children: jsx(CompactCompilerLab, {
							ctx,
							rows: 5,
							onInspectFinding: handleInspectFinding,
						}),
					})
				: selectedSymbol
					? jsxs('div', {
							className: 'flex-1 min-h-0 flex flex-col overflow-hidden',
							children: [
								jsxs('div', {
									className:
										'px-3 py-1.5 flex items-center justify-between gap-2 shrink-0',
									children: [
										jsx(Button, {
											size: 'xs',
											variant: 'ghost',
											onClick: () => {
												safeHaptic('tap');
												setSelectedSymbol(null);
											},
											children: '← Back',
										}),
										jsxs('div', {
											className: 'flex items-center gap-1 shrink-0',
											children: [
												jsx(Button, {
													size: 'xs',
													variant: 'secondary',
													onClick: () =>
														insertIntoChatComposer(ctx, selectedRef, false),
													children: 'Insert @apple:',
												}),
												jsx(Tip, {
													label: 'Open on developer.apple.com',
													children: jsx(Button, {
														size: 'xs',
														variant: 'ghost',
														onClick: () => safeOpenExternal(ctx, selectedUrl),
														children: '↗',
													}),
												}),
											],
										}),
									],
								}),
								jsx('div', {
									className: 'flex-1 min-h-0',
									children: jsx(SymbolInspectorDetail, {
										ctx,
										item: selectedSymbol,
										liveDoc,
										loadingDoc,
										onSelectTopic: handleSelectTopic,
										hideTopActions: true,
									}),
								}),
							],
						})
					: jsxs('div', {
							className:
								'flex-1 min-h-0 flex flex-col px-3 pb-2 pt-1 gap-2 overflow-hidden',
							children: [
								jsx(SearchField, {
									value: q,
									onChange: (e) =>
										setQ(typeof e === 'string' ? e : (e?.target?.value ?? '')),
									placeholder: 'Search symbols, Grid*, or React idiom…',
								}),

								// Fast borderless framework pill strip + More selector
								jsxs('div', {
									className: 'flex items-center gap-1 flex-wrap shrink-0',
									children: [
										...QUICK_PILL_FRAMEWORKS.map((fw) => {
											const isActive = framework === fw;
											const label = fw || 'All';
											return jsx(
												'button',
												{
													type: 'button',
													onClick: () => {
														safeHaptic('tap');
														setFramework(isActive && fw ? '' : fw);
													},
													className: isActive
														? 'rounded-full px-2.5 py-0.5 text-[10.5px] font-medium bg-(--ui-accent)/15 text-(--ui-accent) transition-colors cursor-pointer border-0'
														: 'rounded-full px-2.5 py-0.5 text-[10.5px] bg-(--ui-bg-input)/40 text-(--ui-text-secondary) hover:text-(--ui-text-primary) hover:bg-(--ui-control-hover-background)/60 transition-colors cursor-pointer border-0',
													children: label,
												},
												label,
											);
										}),
										jsxs(Select, {
											value: isMoreFramework ? framework : '__more__',
											onValueChange: (val) => {
												safeHaptic('tap');
												setFramework(val === '__more__' ? '' : val);
											},
											children: [
												jsx(SelectTrigger, {
													size: 'sm',
													className: isMoreFramework
														? 'h-5 px-2 text-[10.5px] rounded-full border-0 bg-(--ui-accent)/15 text-(--ui-accent) w-auto min-w-0'
														: 'h-5 px-2 text-[10.5px] rounded-full border-0 bg-(--ui-bg-input)/40 text-(--ui-text-tertiary) hover:text-(--ui-text-primary) w-auto min-w-0',
													children: jsx(SelectValue, {
														placeholder: 'More',
													}),
												}),
												jsxs(SelectContent, {
													children: [
														jsx(
															SelectItem,
															{
																value: '__more__',
																children: 'More',
															},
															'__more__',
														),
														...MORE_FRAMEWORKS.map((fw) =>
															jsx(SelectItem, { value: fw, children: fw }, fw),
														),
													],
												}),
											],
										}),
									],
								}),

								!hasQuery
									? jsx(DocsHomeFeed, {
											ctx,
											recentSymbols,
											onSelectSymbol: openSymbolDetail,
											onSelectQuery: (nextQ) => setQ(nextQ),
											onSelectFramework: (nextFw) => setFramework(nextFw),
											onClearRecents: () => clearRecentSymbols(ctx),
										})
									: jsxs('div', {
											className: 'flex-1 min-h-0 flex flex-col gap-1',
											children: [
												jsxs('div', {
													className:
														'flex items-center justify-between px-1 shrink-0',
													children: [
														jsxs('div', {
															className: 'flex items-center gap-1.5',
															children: [
																jsx('span', {
																	className:
																		'text-[10px] text-(--ui-text-tertiary)',
																	children: searching
																		? 'Searching…'
																		: `${items.length} result${items.length === 1 ? '' : 's'}${typeof latencyMs === 'number' && latencyMs > 0 ? ` · ${latencyMs} ms` : ''}`,
																}),
																!searching &&
																activeSearchMode === 'hybrid-768d-rrf'
																	? jsx('span', {
																			className:
																				'text-[9.5px] font-medium px-1.5 py-0.2 rounded-full bg-(--ui-accent)/15 text-(--ui-accent)',
																			children: '768-d',
																		})
																	: null,
															],
														}),
														jsx('button', {
															type: 'button',
															onClick: () => {
																safeHaptic('tap');
																setQ('');
																setFramework('');
															},
															className:
																'text-[10px] text-(--ui-text-tertiary) hover:text-(--ui-text-primary) transition-colors cursor-pointer bg-transparent border-0 p-0',
															children: 'Reset',
														}),
													],
												}),
												jsx(ScrollArea, {
													className: 'flex-1 min-h-0',
													children: items.length
														? jsxs('div', {
																className: 'flex flex-col gap-0.5 pr-1 pb-3',
																children: items.map((it) => {
																	const refToken = formatAppleRef(
																		it.framework,
																		it.title,
																	);
																	return jsxs(
																		'div',
																		{
																			className:
																				'group rounded-lg px-2.5 py-2 flex items-start justify-between gap-2 hover:bg-(--ui-control-hover-background)/60 transition-colors',
																			children: [
																				jsxs('button', {
																					type: 'button',
																					onClick: () => openSymbolDetail(it),
																					className:
																						'min-w-0 flex-1 text-left flex flex-col gap-0.5 cursor-pointer bg-transparent border-0 p-0',
																					children: [
																						jsxs('div', {
																							className:
																								'flex items-center gap-1.5 min-w-0 w-full',
																							children: [
																								jsx('span', {
																									className:
																										'font-mono text-[11.5px] font-medium text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors truncate',
																									children: it.title,
																								}),
																								it.kind
																									? jsx('span', {
																											className:
																												'text-[9.5px] uppercase tracking-wider text-(--ui-text-tertiary) shrink-0',
																											children: it.kind,
																										})
																									: null,
																							],
																						}),
																						it.abstract
																							? jsx('span', {
																									className:
																										'text-[11px] text-(--ui-text-tertiary) line-clamp-1',
																									children: it.abstract,
																								})
																							: null,
																					],
																				}),
																				jsxs('div', {
																					className:
																						'flex items-center gap-1 shrink-0 pt-0.5',
																					children: [
																						jsx('span', {
																							className:
																								'text-[10px] text-(--ui-text-tertiary)',
																							children: it.framework,
																						}),
																						jsx(Tip, {
																							label: `Insert ${refToken}`,
																							children: jsx(Button, {
																								size: 'xs',
																								variant: 'ghost',
																								onClick: () =>
																									insertIntoChatComposer(
																										ctx,
																										refToken,
																										false,
																									),
																								children: '@',
																							}),
																						}),
																					],
																				}),
																			],
																		},
																		it.id || it.path,
																	);
																}),
															})
														: jsx(EmptyState, {
																title: searching
																	? 'Searching…'
																	: 'No matching symbols',
																description: searching
																	? 'Querying the offline iOS 27.4 index.'
																	: 'Try a wildcard (Grid*), broader keyword, or another framework.',
															}),
												}),
											],
										}),
							],
						}),
		],
	});
}
