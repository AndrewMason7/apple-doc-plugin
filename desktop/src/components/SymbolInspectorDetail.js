import { Button, CopyButton, ScrollArea } from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import { GlyphSpinner } from './GlyphSpinner.js';
import {
	formatAppleRef,
	insertIntoChatComposer,
	isSafeAppleDocPath,
	safeHaptic,
	safeOpenExternal,
} from '../services/host-bridge.js';

export function SymbolInspectorDetail({
	ctx,
	item,
	liveDoc,
	loadingDoc,
	onSelectTopic = null,
	hideTopActions = false,
}) {
	if (!item) {
		return jsx('div', {
			className:
				'h-full flex items-center justify-center p-6 text-xs text-(--ui-text-tertiary)',
			children:
				'Select any Apple SDK symbol to inspect its Swift 6 declaration, availability, and DocC metadata.',
		});
	}

	const doc =
		liveDoc && liveDoc.ok && liveDoc.path === item.path ? liveDoc : item;
	const platforms = Array.isArray(doc.platforms || item.platforms)
		? doc.platforms || item.platforms
		: [];
	const declaration = doc.declaration || item.declaration || '';
	const atToken = formatAppleRef(doc.framework, doc.title || item.title);
	const docCall = `get_documentation({ "path": ${JSON.stringify(String(doc.path ?? ''))}, "framework": ${JSON.stringify(String(doc.framework ?? ''))} })`;
	const safeDocUrl = isSafeAppleDocPath(doc.path)
		? `https://developer.apple.com${doc.path}`
		: 'https://developer.apple.com/documentation/';

	return jsx(ScrollArea, {
		className: 'h-full',
		children: jsxs('div', {
			className: 'px-3.5 py-3 flex flex-col gap-3.5',
			children: [
				jsxs('div', {
					className: 'flex flex-col gap-1 min-w-0',
					children: [
						jsxs('div', {
							className: 'flex items-center justify-between gap-2',
							children: [
								jsxs('div', {
									className: 'flex items-center gap-1.5 flex-wrap',
									children: [
										jsx('span', {
											className:
												'text-[10px] font-medium px-2 py-0.5 rounded-full bg-(--ui-bg-input)/60 text-(--ui-text-secondary)',
											children: doc.framework,
										}),
										doc.kind
											? jsx('span', {
													className:
														'text-[10px] uppercase tracking-wider text-(--ui-text-tertiary)',
													children: doc.kind,
												})
											: null,
										loadingDoc ? jsx(GlyphSpinner, {}) : null,
									],
								}),
								jsx(CopyButton, { text: docCall }),
							],
						}),
						jsx('h2', {
							className:
								'text-[15px] font-semibold font-mono text-(--ui-text-primary) break-words leading-snug mt-0.5',
							children: doc.title,
						}),
						doc.path
							? jsx('span', {
									className:
										'text-[10.5px] font-mono text-(--ui-text-tertiary) break-all',
									children: doc.path,
								})
							: null,
						!hideTopActions
							? jsxs('div', {
									className: 'flex items-center gap-1.5 flex-wrap pt-1.5',
									children: [
										jsx(Button, {
											size: 'xs',
											variant: 'secondary',
											onClick: () =>
												insertIntoChatComposer(ctx, atToken, false),
											children: `Insert ${atToken}`,
										}),
										jsx(Button, {
											size: 'xs',
											variant: 'ghost',
											onClick: () => safeOpenExternal(ctx, safeDocUrl),
											children: 'Apple Docs ↗',
										}),
									],
								})
							: null,
					],
				}),

				platforms.length > 0
					? jsxs('div', {
							className: 'flex items-center gap-1 flex-wrap',
							children: platforms.map((p) =>
								jsx(
									'span',
									{
										className:
											'text-[10px] px-2 py-0.5 rounded-full bg-(--ui-bg-input)/45 text-(--ui-text-secondary)',
										children: p,
									},
									p,
								),
							),
						})
					: null,

				doc.deprecation
					? jsxs('div', {
							className:
								'rounded-xl bg-(--ui-bg-input)/60 px-3 py-2.5 text-xs text-(--ui-text-primary)',
							children: [
								jsx('div', {
									className:
										'text-[10px] font-semibold uppercase tracking-wider text-(--ui-accent) mb-0.5',
									children: 'Deprecated',
								}),
								jsx('div', {
									className: 'text-[11.5px] text-(--ui-text-secondary)',
									children: doc.deprecation,
								}),
							],
						})
					: null,

				doc.abstract
					? jsx('p', {
							className:
								'text-[12px] leading-relaxed text-(--ui-text-secondary)',
							children: doc.abstract,
						})
					: null,

				declaration
					? jsxs('div', {
							className: 'flex flex-col gap-1',
							children: [
								jsxs('div', {
									className: 'flex items-center justify-between px-0.5',
									children: [
										jsx('span', {
											className:
												'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
											children: 'Declaration',
										}),
										jsx(CopyButton, { text: declaration }),
									],
								}),
								jsx('pre', {
									className:
										'rounded-xl bg-(--ui-bg-input)/45 p-3 text-[11px] font-mono text-(--ui-text-primary) overflow-x-auto whitespace-pre-wrap break-words leading-relaxed',
									children: declaration,
								}),
							],
						})
					: null,

				Array.isArray(doc.parameters) && doc.parameters.length > 0
					? jsxs('div', {
							className: 'flex flex-col gap-1',
							children: [
								jsx('span', {
									className:
										'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary) px-0.5',
									children: 'Parameters',
								}),
								jsxs('div', {
									className: 'flex flex-col gap-1',
									children: doc.parameters.map((paramLine, idx) =>
										jsx(
											'div',
											{
												className:
													'rounded-lg bg-(--ui-bg-input)/35 px-2.5 py-1.5 font-mono text-[11px] text-(--ui-text-secondary) break-words',
												children: paramLine,
											},
											`param-${idx}`,
										),
									),
								}),
							],
						})
					: null,

				Array.isArray(doc.topics) && doc.topics.length > 0
					? jsxs('div', {
							className: 'flex flex-col gap-2.5 pt-1',
							children: [
								jsx('span', {
									className:
										'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary) px-0.5',
									children: 'Topics',
								}),
								...doc.topics.slice(0, 4).map((sec) =>
									jsxs(
										'div',
										{
											className: 'flex flex-col gap-0.5',
											children: [
												jsx('div', {
													className:
														'text-[11px] font-medium text-(--ui-text-secondary) px-1 mb-0.5',
													children: sec.title,
												}),
												...(sec.items || []).slice(0, 6).map((it) => {
													const canTap =
														typeof onSelectTopic === 'function' && it.title;
													return jsx(
														'button',
														{
															type: 'button',
															disabled: !canTap,
															onClick: () => {
																if (!canTap) return;
																safeHaptic('tap');
																onSelectTopic({
																	title: it.title,
																	path: it.url || '',
																	framework: doc.framework,
																	abstract: it.abstract || '',
																});
															},
															className:
																'group w-full text-left rounded-lg px-2 py-1.5 hover:bg-(--ui-control-hover-background)/60 transition-colors cursor-pointer bg-transparent border-0',
															children: jsxs('div', {
																className: 'flex flex-col gap-0.5',
																children: [
																	jsx('span', {
																		className:
																			'font-mono text-[11px] text-(--ui-text-primary) group-hover:text-(--ui-accent) transition-colors break-words',
																		children: it.title,
																	}),
																	it.abstract
																		? jsx('span', {
																				className:
																					'text-[10.5px] text-(--ui-text-tertiary) line-clamp-2',
																				children: it.abstract,
																			})
																		: null,
																],
															}),
														},
														it.url || it.title,
													);
												}),
											],
										},
										sec.title,
									),
								),
							],
						})
					: null,
			],
		}),
	});
}
