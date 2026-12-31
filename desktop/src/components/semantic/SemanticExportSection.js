/**
 * Apple Developer Documentation Studio — Semantic Configuration Export Section
 */

import { useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import { Button, CopyButton, SegmentedControl } from '@hermes/plugin-sdk';

export function SemanticExportSection({
	handleReset,
	handleSave,
	isDirty = false,
	exportFormat: controlledFormat,
	setExportFormat: controlledSetFormat,
	envSnippet = '',
	mcpSnippet = '',
}) {
	const [localFormat, setLocalFormat] = useState('env');
	const exportFormat =
		controlledFormat !== undefined ? controlledFormat : localFormat;
	const setExportFormat = controlledSetFormat || setLocalFormat;
	const currentSnippet = exportFormat === 'env' ? envSnippet : mcpSnippet;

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
					alignItems: 'center',
				},
				children: [
					jsxs('div', {
						children: [
							jsx('h3', {
								style: { margin: 0, fontSize: '15px', fontWeight: 600 },
								children: '6. Configuration Export & Actions',
							}),
							jsx('p', {
								style: {
									margin: '4px 0 0',
									fontSize: '12px',
									color: 'var(--ui-text-secondary)',
								},
								children:
									'Persist your settings or export them for .env or MCP client configuration.',
							}),
						],
					}),
					jsxs('div', {
						style: { display: 'flex', gap: '8px' },
						children: [
							jsx(Button, {
								variant: 'ghost',
								onClick: handleReset,
								children: 'Reset Defaults',
							}),
							jsx(Button, {
								variant: 'default',
								onClick: handleSave,
								children: isDirty
									? 'Save Changes *'
									: 'Saved to Plugin Storage',
							}),
						],
					}),
				],
			}),
			jsx(SegmentedControl, {
				value: exportFormat,
				onChange: setExportFormat,
				options: [
					{ id: 'env', label: '.env Format' },
					{ id: 'mcp', label: 'MCP Config JSON' },
				],
			}),
			jsxs('div', {
				style: { position: 'relative' },
				children: [
					jsx('pre', {
						style: {
							margin: 0,
							padding: '14px',
							borderRadius: '6px',
							background: 'var(--ui-bg-secondary)',
							fontSize: '12px',
							fontFamily: 'monospace',
							overflowX: 'auto',
							whiteSpace: 'pre-wrap',
							border: '1px solid var(--ui-stroke-secondary)',
							color: 'var(--ui-text-primary)',
						},
						children: currentSnippet,
					}),
					jsx('div', {
						style: { position: 'absolute', top: '10px', right: '10px' },
						children: jsx(CopyButton, {
							text: currentSnippet,
							children: 'Copy Snippet',
						}),
					}),
				],
			}),
		],
	});
}
