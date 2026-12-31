/**
 * Apple Developer Documentation Studio — Semantic Provider Section
 */

import { jsx, jsxs } from 'react/jsx-runtime';
import {
	Badge,
	Button,
	Codicon,
	CopyButton,
	Input,
	SegmentedControl,
	Switch,
} from '@hermes/plugin-sdk';
import { PROVIDER_OPTIONS } from '../../data/constants.js';
import { safeOpenExternal } from '../../services/host-bridge.js';

export function SemanticProviderSection({ ctx, config, updateField }) {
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
								children: '1. Embedding Provider Selection',
							}),
							jsx('p', {
								style: {
									margin: '4px 0 0',
									fontSize: '12px',
									color: 'var(--ui-text-secondary)',
								},
								children:
									'Choose how semantic queries are converted to vector embeddings in standalone Node MCP & .env exports.',
							}),
						],
					}),
					jsx(Badge, {
						variant: 'outline',
						children: 'Node MCP / .env Export',
					}),
				],
			}),
			jsx(SegmentedControl, {
				value: config.provider,
				onChange: (val) => updateField('provider', val),
				options: PROVIDER_OPTIONS.map((p) => ({
					id: p.id,
					label: p.label.split(' ')[0],
				})),
			}),
			// Provider Description Cards
			jsxs('div', {
				style: {
					display: 'grid',
					gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
					gap: '10px',
				},
				children: PROVIDER_OPTIONS.map((p) =>
					jsxs(
						'button',
						{
							type: 'button',
							'aria-pressed': config.provider === p.id,
							onClick: () => updateField('provider', p.id),
							style: {
								padding: '12px',
								borderRadius: '6px',
								cursor: 'pointer',
								textAlign: 'left',
								color: 'var(--ui-text-primary)',
								border:
									config.provider === p.id
										? '2px solid var(--ui-accent)'
										: '1px solid var(--ui-stroke-secondary)',
								background:
									config.provider === p.id
										? 'var(--ui-bg-secondary)'
										: 'transparent',
								transition: 'all 0.15s ease',
							},
							children: [
								jsxs('div', {
									style: {
										display: 'flex',
										alignItems: 'center',
										justifyContent: 'space-between',
										marginBottom: '6px',
									},
									children: [
										jsx('strong', {
											style: { fontSize: '13px' },
											children: p.label,
										}),
										config.provider === p.id &&
											jsx(Codicon, {
												name: 'check',
												style: { color: 'var(--ui-accent)' },
											}),
									],
								}),
								jsx('p', {
									style: {
										margin: 0,
										fontSize: '11px',
										color: 'var(--ui-text-secondary)',
										lineHeight: '1.4',
									},
									children: p.desc,
								}),
							],
						},
						p.id,
					),
				),
			}),

			// Local GGUF Provider Details
			(config.provider === 'local' || config.provider === 'auto') &&
				jsxs('div', {
					style: {
						display: 'flex',
						flexDirection: 'column',
						gap: '12px',
						padding: '14px',
						borderRadius: '6px',
						background: 'var(--ui-bg-secondary)',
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
										jsx('label', {
											htmlFor: 'apple-docs-local-model-path',
											style: {
												fontSize: '13px',
												fontWeight: 600,
												display: 'block',
											},
											children: 'Local GGUF Model Path',
										}),
										jsx('p', {
											style: {
												margin: 0,
												fontSize: '11px',
												color: 'var(--ui-text-secondary)',
											},
											children:
												'Path to Google DeepMind EmbeddingGemma-2 Q8_0 GGUF (768-d).',
										}),
									],
								}),
								jsx(CopyButton, {
									text: 'apple-doc-plugin download-model',
									children: 'Copy Download CLI',
								}),
							],
						}),
						jsx(Input, {
							id: 'apple-docs-local-model-path',
							value: config.localModelPath,
							placeholder:
								'./data/embeddinggemma-2-Q8_0.gguf or $HOME/.cache/apple-docs/model.gguf',
							onChange: (e) =>
								updateField('localModelPath', e.target?.value || ''),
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
											children: 'Apple Silicon Metal GPU Acceleration',
										}),
										jsx('p', {
											style: {
												margin: 0,
												fontSize: '11px',
												color: 'var(--ui-text-tertiary)',
											},
											children:
												'Uses Metal GPU shaders via node-llama-cpp for sub-10ms query embeddings.',
										}),
									],
								}),
								jsx(Switch, {
									'aria-label': 'Apple Silicon Metal GPU Acceleration',
									checked: config.metalAcceleration,
									onCheckedChange: (val) =>
										updateField('metalAcceleration', Boolean(val)),
								}),
							],
						}),
					],
				}),

			// Gemini API Provider Details
			(config.provider === 'gemini' || config.provider === 'auto') &&
				jsxs('div', {
					style: {
						display: 'flex',
						flexDirection: 'column',
						gap: '12px',
						padding: '14px',
						borderRadius: '6px',
						background: 'var(--ui-bg-secondary)',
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
										jsx('strong', {
											style: { fontSize: '13px' },
											children: 'Google Gemini API Key',
										}),
										jsx('p', {
											style: {
												margin: 0,
												fontSize: '11px',
												color: 'var(--ui-text-secondary)',
											},
											children:
												'Used for models/gemini-embedding-2 (768-d) multimodal indexing.',
										}),
									],
								}),
								jsx(Button, {
									variant: 'ghost',
									size: 'sm',
									onClick: () =>
										safeOpenExternal(ctx, 'https://aistudio.google.com/'),
									children: jsxs('span', {
										style: {
											display: 'flex',
											alignItems: 'center',
											gap: '4px',
										},
										children: [
											jsx(Codicon, { name: 'link-external' }),
											'Get Free Key',
										],
									}),
								}),
							],
						}),
						jsxs('div', {
							style: {
								display: 'flex',
								justifyContent: 'space-between',
								alignItems: 'center',
								gap: '10px',
								padding: '10px 12px',
								borderRadius: '6px',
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
										jsx('span', {
											style: { fontSize: '12px', fontWeight: 500 },
											children: 'Managed by Hermes Profile Secrets',
										}),
										jsx('p', {
											style: {
												margin: 0,
												fontSize: '11px',
												color: 'var(--ui-text-secondary)',
											},
											children:
												'Set GEMINI_API_KEY in your Hermes profile .env — read strictly via services.secrets and never saved in plugin storage (ambient ADC is disabled under Hermes).',
										}),
									],
								}),
								jsx(CopyButton, {
									text: 'GEMINI_API_KEY=',
									children: 'Copy Env Name',
								}),
							],
						}),
					],
				}),
		],
	});
}
