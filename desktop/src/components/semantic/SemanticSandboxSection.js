/**
 * Apple Developer Documentation Studio — Semantic Search Sandbox Section
 */

import { useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import { Badge, Button, Input, useMutation } from '@hermes/plugin-sdk';
import { PRESET_SEMANTIC_QUERIES } from '../../data/constants.js';
import { fetchPluginSearch } from '../../services/search-service.js';
import { safeHaptic } from '../../services/host-bridge.js';

function formatSandboxScore(rawScore) {
	if (typeof rawScore !== 'number' || !Number.isFinite(rawScore)) return null;
	return rawScore < 0.1 ? rawScore.toFixed(4) : rawScore.toFixed(2);
}

export function SemanticSandboxSection({
	ctx = null,
	config = null,
	sandboxQuery: controlledQuery,
	setSandboxQuery: controlledSetQuery,
	handleRunSandbox: controlledRun,
	sandboxMutation: controlledMutation,
}) {
	const [localQuery, setLocalQuery] = useState(PRESET_SEMANTIC_QUERIES[0]);
	const [latestResult, setLatestResult] = useState(null);
	const [reqTracker] = useState(() => ({ seq: 0 }));

	const internalMutation = useMutation({
		mutationFn: async ({ queryText, seq }) => {
			const res = await fetchPluginSearch(ctx, {
				q: queryText,
				mode: config?.preferSemantic === false ? 'lexical' : 'semantic',
				limit: config?.maxResults || 20,
			});
			const payload = res?.data || null;
			if (seq === reqTracker.seq) {
				setLatestResult(payload);
			}
			return payload;
		},
	});

	const sandboxQuery =
		controlledQuery !== undefined ? controlledQuery : localQuery;
	const setSandboxQuery = controlledSetQuery || setLocalQuery;
	const activeMutation = controlledMutation || internalMutation;
	const resultData = controlledMutation
		? controlledMutation.data
		: latestResult || internalMutation.data;

	const runSandbox = (overrideQuery) => {
		if (typeof controlledRun === 'function') {
			controlledRun(overrideQuery);
			return;
		}
		safeHaptic('tap');
		const q = (overrideQuery ?? sandboxQuery ?? '').trim();
		if (!q || activeMutation.isPending) return;
		const seq = ++reqTracker.seq;
		internalMutation.mutate({ queryText: q, seq });
	};

	return jsxs('section', {
		style: {
			display: 'flex',
			flexDirection: 'column',
			gap: '14px',
			padding: '16px',
			borderRadius: '8px',
			background: 'var(--ui-bg-primary)',
			border: '1px solid var(--ui-stroke-secondary)',
		},
		children: [
			jsxs('div', {
				children: [
					jsx('h3', {
						style: { margin: 0, fontSize: '15px', fontWeight: 600 },
						children: '4. Live Semantic Search Sandbox',
					}),
					jsx('p', {
						style: {
							margin: '4px 0 0',
							fontSize: '12px',
							color: 'var(--ui-text-secondary)',
						},
						children:
							'Test your live Desktop search bias and result limit against the active corpus and inspect returned ranking scores.',
					}),
				],
			}),
			// Presets
			jsxs('div', {
				style: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
				children: PRESET_SEMANTIC_QUERIES.map((preset) =>
					jsx(
						Button,
						{
							variant: sandboxQuery === preset ? 'secondary' : 'ghost',
							size: 'sm',
							onClick: () => {
								setSandboxQuery(preset);
								runSandbox(preset);
							},
							children: preset,
						},
						preset,
					),
				),
			}),
			// Input and Run
			jsxs('div', {
				style: { display: 'flex', flexDirection: 'column', gap: '6px' },
				children: [
					jsx('label', {
						htmlFor: 'apple-docs-sandbox-query',
						style: {
							fontSize: '12px',
							fontWeight: 500,
							color: 'var(--ui-text-secondary)',
						},
						children: 'Sandbox Query',
					}),
					jsxs('div', {
						style: { display: 'flex', gap: '8px' },
						children: [
							jsx(Input, {
								id: 'apple-docs-sandbox-query',
								value: sandboxQuery,
								placeholder: 'Type behavioral query...',
								style: { flex: 1 },
								onChange: (e) => setSandboxQuery(e.target?.value || ''),
								onKeyDown: (e) => {
									if (e.key === 'Enter') runSandbox();
								},
							}),
							jsx(Button, {
								variant: 'default',
								onClick: () => runSandbox(),
								disabled: activeMutation.isPending,
								children: activeMutation.isPending
									? 'Searching...'
									: 'Run Query',
							}),
						],
					}),
				],
			}),
			// Sandbox Results
			resultData &&
				jsxs('div', {
					style: {
						display: 'flex',
						flexDirection: 'column',
						gap: '8px',
						padding: '12px',
						borderRadius: '6px',
						background: 'var(--ui-bg-secondary)',
						maxHeight: '300px',
						overflowY: 'auto',
					},
					children: [
						jsxs('div', {
							style: {
								display: 'flex',
								justifyContent: 'space-between',
								alignItems: 'center',
							},
							children: [
								jsxs('span', {
									style: {
										fontSize: '12px',
										color: 'var(--ui-text-secondary)',
									},
									children: [
										`Returned ${resultData.results?.length || 0} hits in `,
										jsx('strong', {
											children: `${resultData.latencyMs ?? 0}ms`,
										}),
										` (${resultData.mode || 'semantic'})`,
									],
								}),
								resultData.offlineFallback &&
									jsx(Badge, {
										variant: 'warn',
										children: 'Offline Fallback',
									}),
							],
						}),
						(resultData.results || []).map((hit, idx) => {
							const displayScore = formatSandboxScore(hit.score);
							return jsxs(
								'div',
								{
									style: {
										display: 'flex',
										justifyContent: 'space-between',
										alignItems: 'center',
										padding: '8px 10px',
										borderRadius: '4px',
										background: 'var(--ui-bg-primary)',
										border: '1px solid var(--ui-stroke-secondary)',
									},
									children: [
										jsxs('div', {
											style: {
												display: 'flex',
												flexDirection: 'column',
												gap: '2px',
											},
											children: [
												jsxs('div', {
													style: {
														display: 'flex',
														alignItems: 'center',
														gap: '6px',
													},
													children: [
														jsx('strong', {
															style: { fontSize: '13px' },
															children: hit.title,
														}),
														jsx(Badge, {
															variant: 'outline',
															children: hit.framework,
														}),
													],
												}),
												jsx('span', {
													style: {
														fontSize: '11px',
														color: 'var(--ui-text-secondary)',
													},
													children:
														hit.abstract || 'Apple Developer Documentation',
												}),
											],
										}),
										displayScore !== null &&
											jsx(Badge, {
												variant: 'default',
												children: `Score: ${displayScore}`,
											}),
									],
								},
								hit.id || hit.path || `hit-${idx}`,
							);
						}),
					],
				}),
		],
	});
}
