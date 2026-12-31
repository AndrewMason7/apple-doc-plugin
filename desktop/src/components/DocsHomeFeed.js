/**
 * Apple Developer Documentation — Smart Zero-Query Home Feed
 *
 * Borderless Raycast-style landing state inside the Docs pane when no search
 * query or framework filter is active: Recent lookups, React/Web -> SwiftUI
 * Idiom shortcuts, iOS 27.4 framework pills, and starter symbols.
 */

import { Button, Codicon, ScrollArea, Tip } from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import {
	HOME_EXPLORE_FRAMEWORKS,
	HOME_IDIOM_SHORTCUTS,
} from '../data/constants.js';
import { FALLBACK_SYMBOLS } from '../data/fallbacks.js';
import {
	formatAppleRef,
	insertIntoChatComposer,
	safeHaptic,
} from '../services/host-bridge.js';

function SectionLabel({ title, actionLabel = null, onAction = null }) {
	return jsxs('div', {
		className: 'flex items-center justify-between px-1 mb-1',
		children: [
			jsx('span', {
				className:
					'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
				children: title,
			}),
			actionLabel && typeof onAction === 'function'
				? jsx('button', {
						type: 'button',
						onClick: onAction,
						className:
							'text-[10px] text-(--ui-text-tertiary) hover:text-(--ui-text-primary) transition-colors cursor-pointer bg-transparent border-0 p-0',
						children: actionLabel,
					})
				: null,
		],
	});
}

export function DocsHomeFeed({
	ctx,
	recentSymbols = [],
	onSelectSymbol,
	onSelectQuery,
	onSelectFramework,
	onClearRecents,
}) {
	const recents = Array.isArray(recentSymbols) ? recentSymbols : [];
	const starters = FALLBACK_SYMBOLS.slice(0, 4);

	return jsx(ScrollArea, {
		className: 'flex-1 min-h-0',
		children: jsxs('div', {
			className: 'flex flex-col gap-4 px-1 pb-4 pt-1',
			children: [
				recents.length > 0
					? jsxs('div', {
							className: 'flex flex-col gap-0.5',
							children: [
								jsx(SectionLabel, {
									title: 'Recent',
									actionLabel: 'Clear',
									onAction: () => {
										safeHaptic('tap');
										if (typeof onClearRecents === 'function') onClearRecents();
									},
								}),
								...recents.map((item) => {
									const refToken = formatAppleRef(item.framework, item.title);
									return jsxs(
										'div',
										{
											className:
												'group rounded-lg px-2 py-1.5 flex items-center justify-between gap-2 hover:bg-(--ui-control-hover-background)/60 transition-colors',
											children: [
												jsxs('button', {
													type: 'button',
													onClick: () => {
														safeHaptic('tap');
														if (typeof onSelectSymbol === 'function') {
															onSelectSymbol(item);
														}
													},
													className:
														'min-w-0 flex-1 text-left flex items-center gap-2 cursor-pointer bg-transparent border-0 p-0',
													children: [
														jsx(Codicon, {
															name: 'history',
															className:
																'text-[11px] text-(--ui-text-tertiary) shrink-0',
														}),
														jsx('span', {
															className:
																'font-mono text-[11.5px] font-medium text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors truncate',
															children: item.title,
														}),
													],
												}),
												jsxs('div', {
													className: 'flex items-center gap-1.5 shrink-0',
													children: [
														jsx('span', {
															className:
																'text-[10px] text-(--ui-text-tertiary)',
															children: item.framework,
														}),
														jsx(Tip, {
															label: `Insert ${refToken}`,
															children: jsx(Button, {
																size: 'xs',
																variant: 'ghost',
																onClick: () =>
																	insertIntoChatComposer(ctx, refToken, false),
																children: '@',
															}),
														}),
													],
												}),
											],
										},
										item.path || item.title,
									);
								}),
							],
						})
					: null,

				jsxs('div', {
					className: 'flex flex-col gap-0.5',
					children: [
						jsx(SectionLabel, { title: 'React / Web → SwiftUI' }),
						...HOME_IDIOM_SHORTCUTS.map((row) =>
							jsxs(
								'button',
								{
									type: 'button',
									onClick: () => {
										safeHaptic('tap');
										if (typeof onSelectQuery === 'function') {
											onSelectQuery(row.query);
										}
									},
									className:
										'group w-full rounded-lg px-2 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-(--ui-control-hover-background)/60 transition-colors cursor-pointer bg-transparent border-0',
									children: [
										jsxs('div', {
											className: 'flex items-center gap-1.5 min-w-0',
											children: [
												jsx('span', {
													className:
														'text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-(--ui-bg-input)/50 text-(--ui-text-tertiary) shrink-0',
													children: row.ecosystem,
												}),
												jsx('span', {
													className:
														'font-mono text-[11px] text-(--ui-text-secondary) truncate',
													children: row.idiom,
												}),
											],
										}),
										jsxs('span', {
											className:
												'font-mono text-[11px] font-medium text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors shrink-0',
											children: ['→ ', row.swiftTarget],
										}),
									],
								},
								row.idiom,
							),
						),
					],
				}),

				jsxs('div', {
					className: 'flex flex-col gap-1.5',
					children: [
						jsx(SectionLabel, { title: 'Explore iOS 27.4' }),
						jsxs('div', {
							className: 'flex items-center gap-1.5 flex-wrap px-1',
							children: HOME_EXPLORE_FRAMEWORKS.map((fw) =>
								jsx(
									'button',
									{
										type: 'button',
										onClick: () => {
											safeHaptic('tap');
											if (typeof onSelectFramework === 'function') {
												onSelectFramework(fw);
											}
										},
										className:
											'rounded-full px-2.5 py-1 text-[11px] bg-(--ui-bg-input)/45 text-(--ui-text-secondary) hover:text-(--ui-text-primary) hover:bg-(--ui-control-hover-background)/70 transition-colors cursor-pointer border-0',
										children: fw,
									},
									fw,
								),
							),
						}),
					],
				}),

				recents.length === 0
					? jsxs('div', {
							className: 'flex flex-col gap-0.5',
							children: [
								jsx(SectionLabel, { title: 'Featured Symbols' }),
								...starters.map((sym) =>
									jsxs(
										'button',
										{
											type: 'button',
											onClick: () => {
												safeHaptic('tap');
												if (typeof onSelectSymbol === 'function') {
													onSelectSymbol(sym);
												}
											},
											className:
												'group w-full rounded-lg px-2 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-(--ui-control-hover-background)/60 transition-colors cursor-pointer bg-transparent border-0',
											children: [
												jsx('span', {
													className:
														'font-mono text-[11.5px] font-medium text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors truncate',
													children: sym.title,
												}),
												jsx('span', {
													className:
														'text-[10px] text-(--ui-text-tertiary) shrink-0',
													children: sym.framework,
												}),
											],
										},
										sym.id || sym.path,
									),
								),
							],
						})
					: null,
			],
		}),
	});
}
