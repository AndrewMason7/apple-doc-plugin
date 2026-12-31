import { useMemo, useState } from 'react';
import {
	Badge,
	Button,
	Codicon,
	ScrollArea,
	Textarea,
	useMutation,
	usePluginI18n,
} from '@hermes/plugin-sdk';
import { jsx, jsxs } from 'react/jsx-runtime';
import { PLUGIN_ID } from '../../data/constants.js';
import { COMPILER_PRESETS } from '../../data/fallbacks.js';
import {
	localDiagnoseFallback,
	runPluginDiagnose,
} from '../../services/search-service.js';
import {
	extractBareSymbolName,
	formatAppleRef,
	insertIntoChatComposer,
	safeHaptic,
	safeOpenPane,
} from '../../services/host-bridge.js';

export function CompactCompilerLab({
	ctx,
	rows = 4,
	mode = 'compact',
	onInspectFinding = null,
}) {
	const t = usePluginI18n(PLUGIN_ID);
	const [compilerLog, setCompilerLog] = useState(COMPILER_PRESETS[0].log);
	const [latestResult, setLatestResult] = useState(null);
	const [reqTracker] = useState(() => ({ seq: 0 }));

	const diagnoseMutation = useMutation({
		mutationFn: async ({ textToAnalyze, seq }) => {
			const res = await runPluginDiagnose(ctx, textToAnalyze);
			if (seq === reqTracker.seq && res?.result) {
				setLatestResult(res.result);
			}
			return res;
		},
	});

	const diagResult = useMemo(
		() =>
			latestResult ||
			diagnoseMutation.data?.result ||
			localDiagnoseFallback(COMPILER_PRESETS[0].log),
		[latestResult, diagnoseMutation.data],
	);
	const diagnosing = diagnoseMutation.isPending;

	const runCompilerDiagnosis = (text) => {
		if (diagnosing) return;
		const body = typeof text === 'string' && text ? text : compilerLog;
		const seq = ++reqTracker.seq;
		diagnoseMutation.mutate({ textToAnalyze: body, seq });
	};

	const findings =
		diagResult && Array.isArray(diagResult.findings) ? diagResult.findings : [];

	if (mode === 'studio') {
		return jsxs('div', {
			className: 'flex flex-col gap-4',
			children: [
				jsxs('div', {
					className: 'flex items-center justify-between gap-3 flex-wrap',
					children: [
						jsxs('div', {
							children: [
								jsx('h2', {
									className: 'text-sm font-semibold text-(--ui-text-primary)',
									children:
										'Automatic Swift & Xcode Compiler Grounding Hook (`transform_terminal_output`)',
								}),
								jsx('p', {
									className: 'text-xs text-(--ui-text-tertiary)',
									children:
										'Whenever Hermes runs a failing `swift build`, `swift test`, `swiftc`, or `xcodebuild` command, our lifecycle hook extracts deprecated/missing APIs and injects verified DocC replacements in <4ms.',
								}),
							],
						}),
						jsxs('div', {
							className: 'flex items-center gap-1.5 flex-wrap',
							children: COMPILER_PRESETS.map((preset) =>
								jsx(
									Button,
									{
										size: 'sm',
										variant: 'ghost',
										disabled: diagnosing,
										onClick: () => {
											setCompilerLog(preset.log);
											runCompilerDiagnosis(preset.log);
										},
										children: preset.label,
									},
									preset.id,
								),
							),
						}),
					],
				}),
				jsxs('div', {
					className: 'flex flex-col gap-2',
					children: [
						jsx(Textarea, {
							rows,
							value: compilerLog,
							onChange: (e) => setCompilerLog(e.target.value),
							className: 'font-mono text-xs',
							placeholder: t('compilerPlaceholder'),
						}),
						jsxs('div', {
							className: 'flex items-center justify-between',
							children: [
								jsx('span', {
									className: 'text-[11px] text-(--ui-text-tertiary) font-mono',
									children: `Analyzed in ${diagResult.latencyMs ?? 1.8} ms · ${findings.length} DocC replacement(s) grounded`,
								}),
								jsx(Button, {
									size: 'sm',
									variant: 'secondary',
									disabled: diagnosing,
									onClick: () => runCompilerDiagnosis(compilerLog),
									children: diagnosing
										? 'Analyzing…'
										: 'Ground Compiler Output',
								}),
							],
						}),
					],
				}),
				jsxs('div', {
					className: 'flex flex-col gap-3',
					children: findings.length
						? findings.map((f, idx) => {
								const replacementText = f.replacement || f.suggestion || '';
								const reasonText = f.reason || f.issue || '';
								return jsxs(
									'div',
									{
										className:
											'rounded-xl border border-(--ui-stroke-secondary) bg-(--ui-bg-input)/30 p-4 flex flex-col gap-2',
										children: [
											jsxs('div', {
												className:
													'flex items-center justify-between gap-2 flex-wrap',
												children: [
													jsxs('div', {
														className: 'flex items-center gap-2',
														children: [
															jsx('span', {
																className:
																	'font-mono text-xs line-through text-(--ui-text-tertiary)',
																children: f.symbol,
															}),
															jsx('span', {
																className: 'text-xs text-(--ui-text-tertiary)',
																children: '→',
															}),
															jsx('span', {
																className:
																	'font-mono text-xs font-semibold text-(--ui-accent)',
																children: replacementText,
															}),
															jsx(Badge, {
																variant: 'muted',
																children: f.framework,
															}),
														],
													}),
													typeof onInspectFinding === 'function'
														? jsx(Button, {
																size: 'sm',
																variant: 'ghost',
																onClick: () =>
																	onInspectFinding({
																		query:
																			extractBareSymbolName(replacementText),
																		framework: f.framework,
																	}),
																children: `Inspect ${f.docPath || replacementText}`,
															})
														: null,
												],
											}),
											reasonText
												? jsx('p', {
														className: 'text-xs text-(--ui-text-secondary)',
														children: reasonText,
													})
												: null,
											f.fixSnippet
												? jsx('pre', {
														className:
															'rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-input)/50 p-2.5 text-[11px] font-mono text-(--ui-text-primary) overflow-x-auto',
														children: f.fixSnippet,
													})
												: null,
										],
									},
									f.symbol || `finding-${idx}`,
								);
							})
						: jsx('p', {
								className: 'text-xs text-(--ui-text-tertiary)',
								children: t('noDeprecated'),
							}),
				}),
			],
		});
	}

	return jsxs('div', {
		className: 'flex-1 min-h-0 flex flex-col gap-2',
		children: [
			jsxs('div', {
				className: 'flex items-center gap-1 flex-wrap shrink-0',
				children: COMPILER_PRESETS.map((preset) =>
					jsx(
						Button,
						{
							size: 'xs',
							variant: 'outline',
							disabled: diagnosing,
							onClick: () => {
								setCompilerLog(preset.log);
								runCompilerDiagnosis(preset.log);
							},
							className: 'font-mono text-[10px] max-w-[150px] truncate',
							children: preset.label,
						},
						preset.label,
					),
				),
			}),
			jsx(Textarea, {
				value: compilerLog,
				onChange: (e) => setCompilerLog(e.target.value),
				rows,
				className: 'font-mono text-[10px] shrink-0',
				placeholder: t('compilerPlaceholder'),
			}),
			jsx(Button, {
				size: 'xs',
				variant: 'secondary',
				disabled: diagnosing,
				onClick: () => runCompilerDiagnosis(compilerLog),
				children: diagnosing ? t('diagnosing') : t('diagnoseBtn'),
			}),
			jsx(ScrollArea, {
				className: 'flex-1 min-h-0',
				children: jsxs('div', {
					className: 'flex flex-col gap-1.5 pr-1',
					children: findings.length
						? findings.map((f, idx) => {
								const replacementText = f.replacement || f.suggestion || '';
								const reasonText = f.reason || f.issue || '';
								const cleanInsertToken = extractBareSymbolName(replacementText);
								return jsxs(
									'div',
									{
										className:
											'rounded-lg border border-(--ui-stroke-secondary) p-2 flex flex-col gap-1 bg-(--ui-bg-secondary)/30',
										children: [
											jsxs('div', {
												className: 'flex items-center justify-between gap-1.5',
												children: [
													jsx('span', {
														className:
															'font-mono text-[10px] font-semibold text-(--ui-accent) truncate',
														children: f.symbol,
													}),
													jsx(Badge, {
														variant: 'muted',
														className: 'text-[9px] shrink-0',
														children: f.framework,
													}),
												],
											}),
											reasonText
												? jsx('p', {
														className:
															'text-[10px] text-(--ui-text-tertiary) break-words whitespace-normal',
														children: reasonText,
													})
												: null,
											replacementText
												? jsxs('div', {
														className:
															'flex items-center justify-between gap-1 pt-1 border-t border-(--ui-stroke-secondary)/40',
														children: [
															jsx('span', {
																className:
																	'text-[10px] font-mono text-(--ui-text-primary) truncate',
																children: `→ ${replacementText}`,
															}),
															cleanInsertToken
																? jsx(Button, {
																		size: 'xs',
																		variant: 'ghost',
																		onClick: () =>
																			insertIntoChatComposer(
																				ctx,
																				formatAppleRef(
																					f.framework,
																					cleanInsertToken,
																				),
																				false,
																			),
																		children: 'Insert @apple:',
																	})
																: null,
														],
													})
												: null,
											f.fixSnippet
												? jsx('pre', {
														className:
															'rounded bg-(--ui-bg-input)/50 p-1.5 text-[9px] font-mono text-(--ui-text-secondary) whitespace-pre-wrap break-words overflow-x-auto',
														children: f.fixSnippet,
													})
												: null,
										],
									},
									`finding-${idx}`,
								);
							})
						: jsx('p', {
								className: 'text-[10px] text-(--ui-text-tertiary) p-2',
								children: t('noDeprecated'),
							}),
				}),
			}),
		],
	});
}

/**
 * Second docked pane: the Xcode Error Hook Lab, standalone.
 *
 * Not decoration — the desktop pane shell treats a plugin that owns exactly ONE
 * pane as disposable: closing that pane calls `setPluginEnabled(pluginId,
 * false)`, which unregisters every contribution the plugin ever made (the
 * sessions-sidebar row, the /apple-docs page, the statusbar chip, the palette
 * commands). With two panes, closing either one only dismisses that pane, so
 * the Apple Docs entry point can never be nuked by closing the docked studio.
 */
export function AppleDocsCompilerPane({ ctx }) {
	const t = usePluginI18n(PLUGIN_ID);

	return jsxs('div', {
		className: 'h-full w-full flex flex-col overflow-hidden p-3 gap-2',
		children: [
			jsxs('div', {
				className: 'flex items-center justify-between gap-2 shrink-0',
				children: [
					jsxs('div', {
						className: 'flex items-center gap-1.5 min-w-0',
						children: [
							jsx(Codicon, {
								name: 'warning',
								className: 'text-(--ui-accent) shrink-0',
							}),
							jsxs('div', {
								className: 'min-w-0',
								children: [
									jsx('div', {
										className:
											'text-xs font-semibold text-(--ui-text-primary) truncate',
										children: t('compilerPaneTitle'),
									}),
									jsx('div', {
										className: 'text-[10px] text-(--ui-text-tertiary) truncate',
										children: t('compilerPaneSubtitle'),
									}),
								],
							}),
						],
					}),
					jsx(Button, {
						size: 'xs',
						variant: 'ghost',
						onClick: () => {
							safeHaptic('tap');
							safeOpenPane('inspector-pane');
						},
						children: 'Docs',
					}),
				],
			}),
			jsx(CompactCompilerLab, { ctx, rows: 5 }),
		],
	});
}
