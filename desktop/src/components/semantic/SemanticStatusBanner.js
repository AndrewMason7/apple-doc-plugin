/**
 * Apple Developer Documentation Studio — Semantic Status Banner
 */

import { jsx, jsxs } from 'react/jsx-runtime';
import { Badge, Codicon, StatusDot } from '@hermes/plugin-sdk';

export function SemanticStatusBanner({
	config,
	vectorCount = 0,
	isHybridReady = false,
	isOnline = false,
}) {
	return jsxs('div', {
		style: {
			display: 'grid',
			gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
			gap: '12px',
			padding: '16px',
			borderRadius: '8px',
			background: 'var(--ui-bg-secondary)',
			border: '1px solid var(--ui-stroke-secondary)',
		},
		children: [
			// Status 1: Semantic Engine State
			jsxs('div', {
				style: { display: 'flex', flexDirection: 'column', gap: '4px' },
				children: [
					jsx('span', {
						style: {
							fontSize: '11px',
							textTransform: 'uppercase',
							letterSpacing: '0.05em',
							color: 'var(--ui-text-tertiary)',
						},
						children: 'Semantic Engine State',
					}),
					jsxs('div', {
						style: {
							display: 'flex',
							alignItems: 'center',
							gap: '8px',
							marginTop: '2px',
						},
						children: [
							jsx(StatusDot, {
								tone: isHybridReady ? 'good' : isOnline ? 'warn' : 'muted',
							}),
							jsx('span', {
								style: { fontWeight: 600, fontSize: '14px' },
								children: isHybridReady
									? 'Hybrid (RRF 768-d Active)'
									: 'Lexical BM25 (Vectors Needed)',
							}),
						],
					}),
				],
			}),
			// Status 2: Hydrated Vectors
			jsxs('div', {
				style: { display: 'flex', flexDirection: 'column', gap: '4px' },
				children: [
					jsx('span', {
						style: {
							fontSize: '11px',
							textTransform: 'uppercase',
							letterSpacing: '0.05em',
							color: 'var(--ui-text-tertiary)',
						},
						children: 'Hydrated Vectors',
					}),
					jsxs('div', {
						style: {
							display: 'flex',
							alignItems: 'center',
							gap: '6px',
							marginTop: '2px',
						},
						children: [
							jsx('span', {
								style: { fontWeight: 600, fontSize: '14px' },
								children: `${vectorCount.toLocaleString()} items`,
							}),
							jsx(Badge, {
								variant: isHybridReady ? 'success' : 'warn',
								children: isHybridReady
									? 'Complete'
									: `${vectorCount}/${config.minSemanticItems || 100}`,
							}),
						],
					}),
				],
			}),
			// Status 3: Configured Provider
			jsxs('div', {
				style: { display: 'flex', flexDirection: 'column', gap: '4px' },
				children: [
					jsx('span', {
						style: {
							fontSize: '11px',
							textTransform: 'uppercase',
							letterSpacing: '0.05em',
							color: 'var(--ui-text-tertiary)',
						},
						children: 'Configured Provider',
					}),
					jsxs('div', {
						style: {
							display: 'flex',
							alignItems: 'center',
							gap: '6px',
							marginTop: '2px',
						},
						children: [
							jsx(Badge, {
								variant: 'outline',
								children: config.provider.toUpperCase(),
							}),
							jsx('span', {
								style: {
									fontSize: '12px',
									color: 'var(--ui-text-secondary)',
								},
								children: `${config.dimensions}-d`,
							}),
						],
					}),
				],
			}),
			// Status 4: Hardware Acceleration
			jsxs('div', {
				style: { display: 'flex', flexDirection: 'column', gap: '4px' },
				children: [
					jsx('span', {
						style: {
							fontSize: '11px',
							textTransform: 'uppercase',
							letterSpacing: '0.05em',
							color: 'var(--ui-text-tertiary)',
						},
						children: 'Hardware Acceleration',
					}),
					jsxs('div', {
						style: {
							display: 'flex',
							alignItems: 'center',
							gap: '6px',
							marginTop: '2px',
						},
						children: [
							jsx(Codicon, { name: 'chip', style: { fontSize: '14px' } }),
							jsx('span', {
								style: { fontSize: '13px', fontWeight: 500 },
								children: config.metalAcceleration
									? 'Apple Silicon Metal GPU'
									: 'CPU Only',
							}),
						],
					}),
				],
			}),
		],
	});
}
