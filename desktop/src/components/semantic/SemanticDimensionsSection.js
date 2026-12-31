/**
 * Apple Developer Documentation Studio — Semantic Dimensions Section
 */

import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import {
	Badge,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@hermes/plugin-sdk';
import { DIMENSION_OPTIONS } from '../../data/constants.js';

export function SemanticDimensionsSection({ config, updateField }) {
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
				style: {
					display: 'flex',
					justifyContent: 'space-between',
					alignItems: 'flex-start',
					flexWrap: 'wrap',
					gap: '8px',
				},
				children: [
					jsxs('div', {
						children: [
							jsx('h3', {
								style: { margin: 0, fontSize: '15px', fontWeight: 600 },
								children: '2. Vector Dimensions (Matryoshka MRL)',
							}),
							jsx('p', {
								style: {
									margin: '4px 0 0',
									fontSize: '12px',
									color: 'var(--ui-text-secondary)',
								},
								children:
									'Embedding dimensions for standalone Node MCP & .env exports must match stored corpus vectors in SQLite. 768-d is the canonical standard.',
							}),
						],
					}),
					jsx(Badge, {
						variant: 'outline',
						children: 'Node MCP / .env Export',
					}),
				],
			}),
			jsxs('div', {
				style: {
					display: 'flex',
					alignItems: 'center',
					gap: '12px',
					flexWrap: 'wrap',
				},
				children: [
					jsx('label', {
						htmlFor: 'apple-docs-dimensions-select',
						style: { fontSize: '13px', fontWeight: 500, minWidth: '130px' },
						children: 'Target Dimensions:',
					}),
					jsx(Select, {
						value: String(config.dimensions),
						onValueChange: (val) => updateField('dimensions', Number(val)),
						children: jsxs(Fragment, {
							children: [
								jsx(SelectTrigger, {
									id: 'apple-docs-dimensions-select',
									style: { width: '280px' },
									children: jsx(SelectValue, {
										placeholder: 'Select vector width',
									}),
								}),
								jsx(SelectContent, {
									children: DIMENSION_OPTIONS.map((d) =>
										jsx(
											SelectItem,
											{
												value: d.id,
												children: d.label,
											},
											d.id,
										),
									),
								}),
							],
						}),
					}),
					Number(config.dimensions) !== 768 &&
						jsx(Badge, {
							variant: 'warn',
							children: 'Dimension mismatch requires re-embedding index',
						}),
				],
			}),
		],
	});
}
