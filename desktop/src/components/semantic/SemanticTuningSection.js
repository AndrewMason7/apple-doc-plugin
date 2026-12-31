/**
 * Apple Developer Documentation Studio — Semantic Tuning & Fusion Section
 */

import { jsx, jsxs } from 'react/jsx-runtime';
import { Badge, Input, SegmentedControl, Switch } from '@hermes/plugin-sdk';

export function SemanticTuningSection({ config, updateField }) {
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
						children: '3. Ranking & Hybrid Fusion (RRF) Dial',
					}),
					jsx('p', {
						style: {
							margin: '4px 0 0',
							fontSize: '12px',
							color: 'var(--ui-text-secondary)',
						},
						children:
							'Search Bias & Max Results apply immediately in the live Desktop sandbox; threshold & vector import knobs configure standalone Node MCP / .env exports.',
					}),
				],
			}),
			jsxs('div', {
				style: {
					display: 'grid',
					gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
					gap: '16px',
				},
				children: [
					jsxs('div', {
						style: { display: 'flex', flexDirection: 'column', gap: '6px' },
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									alignItems: 'center',
									justifyContent: 'space-between',
									gap: '6px',
								},
								children: [
									jsx('span', {
										style: { fontSize: '13px', fontWeight: 500 },
										children: 'Search Bias (preferSemantic)',
									}),
									jsx(Badge, {
										variant: 'success',
										children: 'Live Sandbox',
									}),
								],
							}),
							jsx(SegmentedControl, {
								value: config.preferSemantic ? 'semantic' : 'lexical',
								onChange: (val) =>
									updateField('preferSemantic', val === 'semantic'),
								options: [
									{ id: 'semantic', label: 'Semantic (Hybrid)' },
									{ id: 'lexical', label: 'Lexical (FTS5)' },
								],
							}),
						],
					}),
					jsxs('div', {
						style: { display: 'flex', flexDirection: 'column', gap: '6px' },
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									alignItems: 'center',
									justifyContent: 'space-between',
									gap: '6px',
								},
								children: [
									jsx('label', {
										htmlFor: 'apple-docs-max-results',
										style: { fontSize: '13px', fontWeight: 500 },
										children: `Max Results Limit: ${config.maxResults}`,
									}),
									jsx(Badge, {
										variant: 'success',
										children: 'Live Sandbox',
									}),
								],
							}),
							jsx(Input, {
								id: 'apple-docs-max-results',
								type: 'number',
								step: '5',
								min: '5',
								max: '100',
								value: String(config.maxResults),
								onChange: (e) => {
									const parsed = parseInt(e.target?.value || '20', 10);
									updateField(
										'maxResults',
										Number.isFinite(parsed)
											? Math.min(100, Math.max(5, parsed))
											: 20,
									);
								},
							}),
						],
					}),
					jsxs('div', {
						style: { display: 'flex', flexDirection: 'column', gap: '6px' },
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									alignItems: 'center',
									justifyContent: 'space-between',
									gap: '6px',
								},
								children: [
									jsx('label', {
										htmlFor: 'apple-docs-min-similarity',
										style: { fontSize: '13px', fontWeight: 500 },
										children: `Cosine Floor (minSimilarity: ${config.minSimilarity})`,
									}),
									jsx(Badge, {
										variant: 'outline',
										children: 'Node MCP',
									}),
								],
							}),
							jsx(Input, {
								id: 'apple-docs-min-similarity',
								type: 'number',
								step: '0.01',
								min: '0.40',
								max: '0.95',
								value: String(config.minSimilarity),
								onChange: (e) => {
									const parsed = parseFloat(e.target?.value || '0.65');
									updateField(
										'minSimilarity',
										Number.isFinite(parsed) ? parsed : 0.65,
									);
								},
							}),
						],
					}),
					jsxs('div', {
						style: { display: 'flex', flexDirection: 'column', gap: '6px' },
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									alignItems: 'center',
									justifyContent: 'space-between',
									gap: '6px',
								},
								children: [
									jsx('label', {
										htmlFor: 'apple-docs-min-semantic-items',
										style: { fontSize: '13px', fontWeight: 500 },
										children: `Activation Threshold (minSemanticItems: ${config.minSemanticItems})`,
									}),
									jsx(Badge, {
										variant: 'outline',
										children: 'Node MCP',
									}),
								],
							}),
							jsx(Input, {
								id: 'apple-docs-min-semantic-items',
								type: 'number',
								step: '10',
								min: '10',
								max: '1000',
								value: String(config.minSemanticItems),
								onChange: (e) => {
									const parsed = parseInt(e.target?.value || '100', 10);
									updateField(
										'minSemanticItems',
										Number.isFinite(parsed) ? parsed : 100,
									);
								},
							}),
						],
					}),
				],
			}),
			// Toggles row
			jsxs('div', {
				style: {
					display: 'flex',
					flexDirection: 'column',
					gap: '10px',
					marginTop: '4px',
				},
				children: [
					jsxs('div', {
						style: {
							display: 'flex',
							justifyContent: 'space-between',
							alignItems: 'center',
						},
						children: [
							jsxs('div', {
								children: [
									jsx('span', {
										style: { fontSize: '13px', fontWeight: 500 },
										children: 'Cross-Framework Idiom Expansion',
									}),
									jsx('p', {
										style: {
											margin: 0,
											fontSize: '11px',
											color: 'var(--ui-text-tertiary)',
										},
										children:
											'Expands React/Android terms (e.g. "useEffect", "SharedPreferences") to Apple equivalents.',
									}),
								],
							}),
							jsx(Switch, {
								'aria-label': 'Cross-Framework Idiom Expansion',
								checked: config.enableIdiomExpansion,
								onCheckedChange: (val) =>
									updateField('enableIdiomExpansion', Boolean(val)),
							}),
						],
					}),
					jsxs('div', {
						style: {
							display: 'flex',
							justifyContent: 'space-between',
							alignItems: 'center',
						},
						children: [
							jsxs('div', {
								children: [
									jsx('span', {
										style: { fontSize: '13px', fontWeight: 500 },
										children: 'Zero-Step Vector Auto-Import (.env export)',
									}),
									jsx('p', {
										style: {
											margin: 0,
											fontSize: '11px',
											color: 'var(--ui-text-tertiary)',
										},
										children:
											'Controls APPLE_DOCS_SKIP_AUTO_IMPORT in exported Node MCP / .env configs.',
									}),
								],
							}),
							jsx(Switch, {
								'aria-label': 'Zero-Step Vector Auto-Import',
								checked: config.autoImportVectors,
								onCheckedChange: (val) =>
									updateField('autoImportVectors', Boolean(val)),
							}),
						],
					}),
				],
			}),
		],
	});
}
