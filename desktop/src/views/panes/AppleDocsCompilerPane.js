/**
 * Apple Developer Documentation — Paste-First Auto-Diagnosing Xcode Error View
 *
 * Starts clean and empty; auto-diagnoses Swift / Xcode compiler output within
 * ~150ms of pasting or typing with zero manual submit button.
 */

import { useMemo, useState } from 'react';
import {
	Button,
	CopyButton,
	Kbd,
	ScrollArea,
	Textarea,
	usePluginI18n,
	useQuery,
} from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import { PLUGIN_ID } from '../../data/constants.js';
import { COMPILER_PRESETS } from '../../data/fallbacks.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import {
	localDiagnoseFallback,
	runPluginDiagnose,
} from '../../services/search-service.js';
import {
	extractBareSymbolName,
	formatAppleRef,
	insertIntoChatComposer,
	safeHaptic,
} from '../../services/host-bridge.js';

const SAMPLE_PILLS = [
	{ label: 'SwiftUI', index: 0 },
	{ label: 'Combine', index: 1 },
	{ label: 'Sheets', index: 2 },
];

export function CompactCompilerLab({ ctx, rows = 4, onInspectFinding = null }) {
	const t = usePluginI18n(PLUGIN_ID);
	const [compilerLog, setCompilerLog] = useState('');
	const debouncedLog = useDebouncedValue(compilerLog, 150, ctx);
	const trimmedLog = debouncedLog.trim();
	const hasInput = Boolean(compilerLog.trim());

	const diagnoseQuery = useQuery({
		queryKey: [PLUGIN_ID, 'diagnose', trimmedLog],
		queryFn: ({ signal } = {}) =>
			runPluginDiagnose(ctx, trimmedLog, { signal }),
		enabled: Boolean(trimmedLog),
		staleTime: 30_000,
	});

	const diagResult = useMemo(() => {
		if (!trimmedLog) return null;
		if (diagnoseQuery.data?.result) return diagnoseQuery.data.result;
		return localDiagnoseFallback(trimmedLog);
	}, [trimmedLog, diagnoseQuery.data]);

	const findings =
		diagResult && Array.isArray(diagResult.findings) ? diagResult.findings : [];

	return jsxs('div', {
		className: 'flex-1 min-h-0 flex flex-col gap-2.5',
		children: [
			jsxs('div', {
				className: 'flex items-center justify-between px-1 shrink-0',
				children: [
					jsx('span', {
						className:
							'text-[10px] font-medium uppercase tracking-wider text-(--ui-text-tertiary)',
						children: hasInput
							? !trimmedLog || diagnoseQuery.isFetching
								? t('diagnosing')
								: `${findings.length} migration${findings.length === 1 ? '' : 's'} · ${diagResult?.latencyMs ?? 1.4} ms`
							: 'Paste Build Output',
					}),
					hasInput
						? jsx('button', {
								type: 'button',
								onClick: () => {
									safeHaptic('tap');
									setCompilerLog('');
								},
								className:
									'text-[10px] text-(--ui-text-tertiary) hover:text-(--ui-text-primary) transition-colors cursor-pointer bg-transparent border-0 p-0',
								children: 'Clear',
							})
						: jsxs('span', {
								className:
									'inline-flex items-center gap-1 text-[10px] text-(--ui-text-tertiary)',
								children: ['Paste ', jsx(Kbd, { children: '⌘V' })],
							}),
				],
			}),

			jsx(Textarea, {
				value: compilerLog,
				onChange: (e) =>
					setCompilerLog(typeof e === 'string' ? e : (e?.target?.value ?? '')),
				rows,
				className:
					'font-mono text-[11px] shrink-0 bg-(--ui-bg-input)/40 border-0 focus-visible:ring-1',
				placeholder: t('compilerPlaceholder'),
			}),

			!hasInput
				? jsxs('div', {
						className: 'flex flex-col gap-2 pt-1 px-1',
						children: [
							jsxs('div', {
								className: 'flex items-center gap-1.5 flex-wrap',
								children: [
									jsx('span', {
										className: 'text-[10px] text-(--ui-text-tertiary) mr-0.5',
										children: 'Try sample:',
									}),
									...SAMPLE_PILLS.map((pill) => {
										const preset = COMPILER_PRESETS[pill.index];
										if (!preset) return null;
										return jsx(
											'button',
											{
												type: 'button',
												onClick: () => {
													safeHaptic('tap');
													setCompilerLog(preset.log);
												},
												className:
													'rounded-full px-2.5 py-0.5 text-[10.5px] bg-(--ui-bg-input)/45 text-(--ui-text-secondary) hover:text-(--ui-text-primary) hover:bg-(--ui-control-hover-background)/70 transition-colors cursor-pointer border-0',
												children: pill.label,
											},
											pill.label,
										);
									}),
								],
							}),
							jsx('p', {
								className:
									'text-[11px] leading-relaxed text-(--ui-text-tertiary)',
								children:
									'Hermes also runs this hook automatically in the background whenever swift build or xcodebuild fails in chat.',
							}),
						],
					})
				: jsx(ScrollArea, {
						className: 'flex-1 min-h-0',
						children: jsxs('div', {
							className: 'flex flex-col gap-2 pr-1 pb-3',
							children: findings.length
								? findings.map((f, idx) => {
										const replacementText = f.replacement || f.suggestion || '';
										const reasonText = f.reason || f.issue || '';
										const cleanInsertToken =
											extractBareSymbolName(replacementText);
										const refToken = cleanInsertToken
											? formatAppleRef(f.framework, cleanInsertToken)
											: '';
										return jsxs(
											'div',
											{
												className:
													'rounded-xl bg-(--ui-bg-input)/35 px-3 py-2.5 flex flex-col gap-1.5',
												children: [
													jsxs('div', {
														className:
															'flex items-center justify-between gap-2 flex-wrap',
														children: [
															jsxs('div', {
																className:
																	'flex items-center gap-1.5 min-w-0 flex-wrap',
																children: [
																	jsx('span', {
																		className:
																			'font-mono text-[11px] line-through text-(--ui-text-tertiary)',
																		children: f.symbol,
																	}),
																	replacementText
																		? jsx('span', {
																				className:
																					'font-mono text-[11px] font-semibold text-(--ui-accent)',
																				children: `→ ${replacementText}`,
																			})
																		: null,
																],
															}),
															jsx('span', {
																className:
																	'text-[10px] text-(--ui-text-tertiary) shrink-0',
																children: f.framework,
															}),
														],
													}),
													reasonText
														? jsx('p', {
																className:
																	'text-[11px] leading-snug text-(--ui-text-secondary) break-words whitespace-normal',
																children: reasonText,
															})
														: null,
													f.fixSnippet
														? jsxs('div', {
																className: 'flex flex-col gap-1 pt-0.5',
																children: [
																	jsx('pre', {
																		className:
																			'rounded-lg bg-(--ui-bg-input)/55 p-2 text-[10px] font-mono text-(--ui-text-primary) whitespace-pre-wrap break-words overflow-x-auto',
																		children: f.fixSnippet,
																	}),
																],
															})
														: null,
													jsxs('div', {
														className:
															'flex items-center justify-between gap-1 pt-0.5',
														children: [
															f.fixSnippet
																? jsx(CopyButton, { text: f.fixSnippet })
																: jsx('span', {}),
															jsxs('div', {
																className: 'flex items-center gap-1',
																children: [
																	typeof onInspectFinding === 'function' &&
																	cleanInsertToken
																		? jsx(Button, {
																				size: 'xs',
																				variant: 'ghost',
																				onClick: () =>
																					onInspectFinding({
																						query: cleanInsertToken,
																						framework: f.framework,
																					}),
																				children: 'Docs →',
																			})
																		: null,
																	refToken
																		? jsx(Button, {
																				size: 'xs',
																				variant: 'ghost',
																				onClick: () =>
																					insertIntoChatComposer(
																						ctx,
																						refToken,
																						false,
																					),
																				children: '@apple:',
																			})
																		: null,
																],
															}),
														],
													}),
												],
											},
											f.symbol || `finding-${idx}`,
										);
									})
								: trimmedLog
									? jsx('p', {
											className:
												'text-[11px] text-(--ui-text-tertiary) px-1 py-2',
											children: t('noDeprecated'),
										})
									: null,
						}),
					}),
		],
	});
}
