import { useEffect, useMemo, useState } from 'react';
import {
	Badge,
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
	useQuery,
} from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import {
	PLUGIN_ID,
	SEMANTIC_ROUTE,
	TOP_FRAMEWORK_PILLS,
} from '../../data/constants.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { AppleDocsBrandMark } from '../../components/AppleDocsBrandMark.js';
import { SymbolInspectorDetail } from '../../components/SymbolInspectorDetail.js';
import { CompactCompilerLab } from './AppleDocsCompilerPane.js';
import {
	fetchPluginDoc,
	fetchPluginSearch,
	localSearchFallback,
} from '../../services/search-service.js';
import {
	formatAppleRef,
	getSidePaneTab,
	insertIntoChatComposer,
	safeHaptic,
	safeNavigate,
	setSidePaneTab,
	subscribeSidePaneTab,
} from '../../services/host-bridge.js';

export function AppleDocsSidePane({ ctx }) {
	const [activeTab, setActiveTab] = useState(() => getSidePaneTab());
	const [q, setQ] = useState('');
	const [framework, setFramework] = useState('');
	const [searchMode, setSearchMode] = useState('semantic');
	const [selectedSymbol, setSelectedSymbol] = useState(null);

	useEffect(() => subscribeSidePaneTab(setActiveTab), []);

	const handleTabChange = (nextTab) => {
		const normalized = nextTab === 'errors' ? 'errors' : 'docs';
		setActiveTab(normalized);
		setSidePaneTab(normalized);
	};

	const handleInspectFinding = ({ query, framework: fw } = {}) => {
		setSelectedSymbol(null);
		if (typeof query === 'string') setQ(query);
		if (typeof fw === 'string') setFramework(fw);
		handleTabChange('docs');
	};

	const debouncedQ = useDebouncedValue(q, 180, ctx);
	const targetQ = debouncedQ.trim();
	const hasQuery = Boolean(targetQ || framework);

	const searchQuery = useQuery({
		queryKey: [PLUGIN_ID, 'search', targetQ, framework, searchMode, 15],
		queryFn: ({ signal } = {}) =>
			fetchPluginSearch(ctx, {
				q: targetQ,
				framework,
				mode: searchMode,
				limit: 15,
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
		],
		queryFn: ({ signal } = {}) =>
			fetchPluginDoc(ctx, {
				path: selectedSymbol?.path,
				framework: selectedSymbol?.framework,
				signal,
			}),
		enabled: Boolean(selectedSymbol && selectedSymbol.path),
		staleTime: 60_000,
	});

	const searching = searchQuery.isFetching;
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

	return jsxs('div', {
		className:
			'h-full w-full flex flex-col overflow-hidden bg-(--ui-bg-primary) text-(--ui-text-primary)',
		children: [
			jsxs('div', {
				className:
					'px-3 py-2.5 border-b border-(--ui-stroke-secondary) flex items-center justify-between gap-2 shrink-0 bg-(--ui-bg-primary)',
				children: [
					jsxs('div', {
						className: 'flex items-center gap-2 min-w-0',
						children: [
							jsx(AppleDocsBrandMark, {
								size: 18,
							}),
							jsx('span', {
								className: 'text-xs font-semibold truncate',
								children: 'Apple Docs',
							}),
						],
					}),
					jsxs('div', {
						className: 'flex items-center gap-1 shrink-0',
						children: [
							jsx(Button, {
								size: 'xs',
								variant: 'ghost',
								title: 'Configure Semantic Search',
								onClick: () => {
									safeHaptic('tap');
									safeNavigate(SEMANTIC_ROUTE);
								},
								children: jsxs('span', {
									style: {
										display: 'flex',
										alignItems: 'center',
										gap: '3px',
									},
									children: [
										jsx(Codicon, { name: 'gear', style: { fontSize: '11px' } }),
										'Settings',
									],
								}),
							}),
						],
					}),
				],
			}),

			jsx('div', {
				className:
					'px-3 py-2 border-b border-(--ui-stroke-secondary) shrink-0 bg-(--ui-bg-primary)',
				children: jsx(SegmentedControl, {
					value: activeTab,
					onChange: handleTabChange,
					options: [
						{ id: 'docs', label: 'Docs' },
						{ id: 'errors', label: 'Xcode Errors' },
					],
				}),
			}),

			activeTab === 'errors'
				? jsx('div', {
						className: 'flex-1 min-h-0 flex flex-col overflow-hidden p-3 gap-2',
						children: jsx(CompactCompilerLab, {
							ctx,
							rows: 5,
							onInspectFinding: handleInspectFinding,
						}),
					})
				: selectedSymbol
					? jsxs('div', {
							className: 'flex-1 min-h-0 flex flex-col',
							children: [
								jsxs('div', {
									className:
										'px-2.5 py-1.5 border-b border-(--ui-stroke-secondary) flex items-center justify-between gap-2 shrink-0 bg-(--ui-bg-secondary)',
									children: [
										jsx(Button, {
											size: 'xs',
											variant: 'ghost',
											onClick: () => setSelectedSymbol(null),
											children: '← Results',
										}),
										jsx('span', {
											className:
												'text-[10px] font-mono text-(--ui-text-tertiary) truncate max-w-[180px]',
											children: selectedSymbol.title,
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
									}),
								}),
							],
						})
					: jsxs('div', {
							className: 'flex-1 min-h-0 flex flex-col p-3 gap-2.5',
							children: [
								jsx(SearchField, {
									value: q,
									onChange: (e) =>
										setQ(typeof e === 'string' ? e : (e?.target?.value ?? '')),
									placeholder: 'Search symbols, Grid*, or React idiom…',
								}),
								jsxs('div', {
									className: 'flex items-center gap-2',
									children: [
										jsxs(Select, {
											value: framework || '__all__',
											onValueChange: (val) =>
												setFramework(val === '__all__' ? '' : val),
											children: [
												jsx(SelectTrigger, {
													size: 'sm',
													className: 'flex-1 min-w-0',
													children: jsx(SelectValue, {
														placeholder: 'All Frameworks',
													}),
												}),
												jsxs(SelectContent, {
													children: TOP_FRAMEWORK_PILLS.map((fw) =>
														jsx(
															SelectItem,
															{
																value: fw || '__all__',
																children: fw || 'All Frameworks',
															},
															fw || '__all__',
														),
													),
												}),
											],
										}),
										jsx(SegmentedControl, {
											value: searchMode,
											onChange: setSearchMode,
											options: [
												{ id: 'semantic', label: 'Hybrid' },
												{ id: 'lexical', label: 'FTS5' },
											],
										}),
									],
								}),
								jsx('div', {
									className: 'text-[10px] text-(--ui-text-tertiary)',
									children: searching
										? 'Searching…'
										: `${items.length} results`,
								}),
								jsx(ScrollArea, {
									className: 'flex-1 min-h-0',
									children: items.length
										? jsxs('div', {
												className: 'flex flex-col gap-2 pr-1',
												children: items.map((it) => {
													const refToken = formatAppleRef(
														it.framework,
														it.title,
													);
													return jsxs(
														'div',
														{
															className:
																'rounded-lg border border-(--ui-stroke-secondary) p-2.5 flex flex-col gap-1.5 hover:bg-(--ui-control-hover-background)/50 transition-colors',
															children: [
																jsxs('button', {
																	type: 'button',
																	className:
																		'w-full text-left flex flex-col gap-1 cursor-pointer bg-transparent border-0 p-0',
																	onClick: () => setSelectedSymbol(it),
																	children: [
																		jsxs('div', {
																			className:
																				'flex items-center justify-between gap-1.5 w-full',
																			children: [
																				jsx('span', {
																					className:
																						'font-mono text-[11px] font-semibold text-(--ui-text-primary) truncate',
																					children: it.title,
																				}),
																				jsx(Badge, {
																					variant: 'muted',
																					className: 'text-[9px] shrink-0',
																					children: it.framework,
																				}),
																			],
																		}),
																		it.abstract
																			? jsx('span', {
																					className:
																						'text-[11px] text-(--ui-text-tertiary) line-clamp-2',
																					children: it.abstract,
																				})
																			: null,
																	],
																}),
																jsxs('div', {
																	className:
																		'flex items-center justify-between gap-1 pt-1 border-t border-(--ui-stroke-secondary)/40',
																	children: [
																		jsx(Button, {
																			size: 'xs',
																			variant: 'ghost',
																			onClick: () => setSelectedSymbol(it),
																			children: 'Docs →',
																		}),
																		jsx(Button, {
																			size: 'xs',
																			variant: 'ghost',
																			onClick: () =>
																				insertIntoChatComposer(
																					ctx,
																					refToken,
																					false,
																				),
																			children: 'Insert @apple:',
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
												title: hasQuery
													? searching
														? 'Searching Apple Docs…'
														: 'No matching symbols'
													: 'Search Apple Docs',
												description: hasQuery
													? searching
														? 'Querying the offline documentation index.'
														: 'Try a broader query or switch framework.'
													: 'Type a symbol name, wildcard (Grid*), or React idiom.',
											}),
								}),
							],
						}),
		],
	});
}
