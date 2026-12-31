/**
 * Apple Developer Documentation Studio — Semantic Indexing & Sources Section
 */

import { useMemo, useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import {
	Badge,
	Codicon,
	CopyButton,
	Input,
	StatusDot,
	Switch,
} from '@hermes/plugin-sdk';
import { generateDoccIndexCommand } from '../../services/semantic-config-service.js';

export function SemanticIndexingSection({
	activeStats,
	vectorCount = 0,
	isHybridReady = false,
	doccPath: controlledPath,
	setDoccPath: controlledSetPath,
	doccFramework: controlledFramework,
	setDoccFramework: controlledSetFramework,
	doccDryRun: controlledDryRun,
	setDoccDryRun: controlledSetDryRun,
	doccCommand: controlledCommand,
}) {
	const [localPath, setLocalPath] = useState('');
	const [localFramework, setLocalFramework] = useState('');
	const [localDryRun, setLocalDryRun] = useState(false);

	const doccPath = controlledPath !== undefined ? controlledPath : localPath;
	const setDoccPath = controlledSetPath || setLocalPath;
	const doccFramework =
		controlledFramework !== undefined ? controlledFramework : localFramework;
	const setDoccFramework = controlledSetFramework || setLocalFramework;
	const doccDryRun =
		controlledDryRun !== undefined ? controlledDryRun : localDryRun;
	const setDoccDryRun = controlledSetDryRun || setLocalDryRun;

	const computedCommand = useMemo(
		() =>
			generateDoccIndexCommand({
				path: doccPath,
				framework: doccFramework,
				dryRun: doccDryRun,
			}),
		[doccPath, doccFramework, doccDryRun],
	);
	const doccCommand =
		controlledCommand !== undefined ? controlledCommand : computedCommand;

	const symbolCountLabel =
		typeof activeStats?.symbolCount === 'number'
			? activeStats.symbolCount.toLocaleString()
			: '—';
	const frameworkCount =
		typeof activeStats?.frameworkCount === 'number'
			? activeStats.frameworkCount
			: Array.isArray(activeStats?.frameworks)
				? activeStats.frameworks.length
				: null;
	const frameworkBadge =
		frameworkCount !== null ? `${frameworkCount} Frameworks` : 'Corpus Offline';
	const ftsHealthy =
		activeStats?.ftsHealthy !== undefined
			? Boolean(activeStats.ftsHealthy)
			: Boolean(activeStats?.ok);
	const hasLiveStats = Boolean(activeStats && activeStats.ok);
	const dbSizeLabel =
		typeof activeStats?.dbSizeMb === 'number' &&
		Number.isFinite(activeStats.dbSizeMb)
			? `${activeStats.dbSizeMb.toFixed(1)} MB`
			: 'Unavailable';
	const dbModeLabel = activeStats?.dbMode || 'Read-Only URI';

	const metrics = [
		{
			id: 'symbols',
			label: 'Indexed Symbols',
			value: jsx('strong', {
				style: { fontSize: '15px' },
				children: symbolCountLabel,
			}),
			extra: jsx(Badge, {
				variant: 'default',
				children: frameworkBadge,
			}),
		},
		{
			id: 'vectors',
			label: 'Semantic Vectors',
			value: jsx('strong', {
				style: { fontSize: '15px' },
				children: vectorCount.toLocaleString(),
			}),
			extra: jsx(Badge, {
				variant: isHybridReady ? 'success' : 'warn',
				children: isHybridReady ? 'Hybrid Active' : 'Lexical Only',
			}),
		},
		{
			id: 'fts',
			label: 'FTS5 Index Health',
			value: jsx(StatusDot, {
				tone: ftsHealthy ? 'good' : hasLiveStats ? 'warn' : 'muted',
			}),
			extra: jsx('span', {
				style: { fontSize: '13px', fontWeight: 500 },
				children: ftsHealthy
					? 'FTS5 Healthy'
					: hasLiveStats
						? 'Verification Needed'
						: 'Offline',
			}),
		},
		{
			id: 'storage',
			label: 'Storage Footprint',
			value: jsx('strong', {
				style: { fontSize: '15px' },
				children: dbSizeLabel,
			}),
			extra: jsx('span', {
				style: {
					fontSize: '11px',
					color: 'var(--ui-text-secondary)',
				},
				children: dbModeLabel,
			}),
		},
	];

	const cliCards = [
		{
			id: 'download-vectors',
			icon: 'cloud-download',
			title: 'Download 768-d Vector Bundle',
			desc: 'Imports pre-computed verified 768-d vectors into runtime SQLite without local compute or API calls.',
			badgeVariant: isHybridReady ? 'success' : 'default',
			badgeText: isHybridReady ? 'Installed' : 'Ready',
			command: 'apple-doc-plugin download-vectors',
		},
		{
			id: 'download-model',
			icon: 'file-binary',
			title: 'Download Local GGUF Model',
			desc: 'Downloads Google DeepMind EmbeddingGemma 2 (~270MB) for Apple Silicon Metal GPU offline inference.',
			badgeVariant: 'outline',
			badgeText: 'Metal GPU',
			command: 'apple-doc-plugin download-model',
		},
		{
			id: 'doctor',
			icon: 'heart',
			title: 'Verify Index Health (Doctor)',
			desc: 'Audits database file size, symbol classifications, vector dimensions, and provider readiness.',
			badgeVariant: ftsHealthy ? 'success' : 'warn',
			badgeText: ftsHealthy
				? 'Healthy'
				: hasLiveStats
					? 'Check Needed'
					: 'Offline',
			command: 'apple-doc-plugin doctor',
		},
		{
			id: 'rebuild',
			icon: 'sync',
			title: 'Re-Index from Apple Documentation',
			desc: 'Crawls Apple developer tutorials & symbol index feeds, extracts previews, and re-embeds.',
			badgeVariant: 'outline',
			badgeText: 'Full Crawl',
			command: 'npm run build:index -- --embed',
		},
	];

	return jsxs('section', {
		style: {
			display: 'flex',
			flexDirection: 'column',
			gap: '16px',
			padding: '16px',
			borderRadius: '8px',
			background: 'var(--ui-bg-primary)',
			border: '1px solid var(--ui-stroke-secondary)',
		},
		children: [
			// Section Header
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
								children: '5. Documentation Indexing & Corpus Sources',
							}),
							jsx('p', {
								style: {
									margin: '4px 0 0',
									fontSize: '12px',
									color: 'var(--ui-text-secondary)',
								},
								children:
									'Manage offline Apple documentation sources, index custom Xcode .doccarchive bundles, download vector packages, or run database verification.',
							}),
						],
					}),
					jsx(Badge, {
						variant: 'outline',
						children: 'Offline SQLite Corpus',
					}),
				],
			}),

			// Corpus Metrics Overview
			jsxs('div', {
				style: {
					display: 'grid',
					gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
					gap: '10px',
					padding: '12px',
					borderRadius: '6px',
					background: 'var(--ui-bg-secondary)',
					border: '1px solid var(--ui-stroke-secondary)',
				},
				children: metrics.map((metric) =>
					jsxs(
						'div',
						{
							style: { display: 'flex', flexDirection: 'column', gap: '2px' },
							children: [
								jsx('span', {
									style: {
										fontSize: '11px',
										color: 'var(--ui-text-tertiary)',
										textTransform: 'uppercase',
									},
									children: metric.label,
								}),
								jsxs('div', {
									style: {
										display: 'flex',
										alignItems: 'center',
										gap: '6px',
									},
									children: [metric.value, metric.extra],
								}),
							],
						},
						metric.id,
					),
				),
			}),

			// Card 1: Xcode & DocC Archive Indexer
			jsxs('div', {
				style: {
					display: 'flex',
					flexDirection: 'column',
					gap: '12px',
					padding: '14px',
					borderRadius: '6px',
					background: 'var(--ui-bg-secondary)',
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
									jsxs('div', {
										style: {
											display: 'flex',
											alignItems: 'center',
											gap: '8px',
										},
										children: [
											jsx(Codicon, {
												name: 'archive',
												style: { color: 'var(--ui-accent)' },
											}),
											jsx('strong', {
												style: { fontSize: '14px' },
												children:
													'Index Local Xcode .doccarchive Documentation',
											}),
										],
									}),
									jsx('p', {
										style: {
											margin: '4px 0 0',
											fontSize: '12px',
											color: 'var(--ui-text-secondary)',
										},
										children:
											'Ingest Swift 6 symbol tables, declarations, and articles directly from custom framework doccarchives or Xcode installation.',
									}),
								],
							}),
							jsx(CopyButton, {
								text: doccCommand,
								children: 'Copy Index Command',
							}),
						],
					}),
					// Inputs row
					jsxs('div', {
						style: {
							display: 'grid',
							gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
							gap: '10px',
						},
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									flexDirection: 'column',
									gap: '4px',
								},
								children: [
									jsx('label', {
										htmlFor: 'apple-docs-docc-path',
										style: { fontSize: '12px', fontWeight: 500 },
										children: 'DocC Path or Search Directory:',
									}),
									jsx(Input, {
										id: 'apple-docs-docc-path',
										value: doccPath,
										placeholder:
											'/path/to/Target.doccarchive or search directory',
										onChange: (e) => setDoccPath(e.target?.value || ''),
									}),
								],
							}),
							jsxs('div', {
								style: {
									display: 'flex',
									flexDirection: 'column',
									gap: '4px',
								},
								children: [
									jsx('label', {
										htmlFor: 'apple-docs-docc-framework',
										style: { fontSize: '12px', fontWeight: 500 },
										children: 'Framework Filter (Optional):',
									}),
									jsx(Input, {
										id: 'apple-docs-docc-framework',
										value: doccFramework,
										placeholder: 'e.g. SwiftUI, MyCustomFramework',
										onChange: (e) => setDoccFramework(e.target?.value || ''),
									}),
								],
							}),
						],
					}),
					// Dry Run Switch & Command Preview
					jsxs('div', {
						style: {
							display: 'flex',
							justifyContent: 'space-between',
							alignItems: 'center',
							flexWrap: 'wrap',
							gap: '8px',
						},
						children: [
							jsxs('div', {
								style: {
									display: 'flex',
									alignItems: 'center',
									gap: '8px',
								},
								children: [
									jsx(Switch, {
										'aria-label': 'Dry Run Mode',
										checked: doccDryRun,
										onCheckedChange: (val) => setDoccDryRun(Boolean(val)),
									}),
									jsxs('div', {
										children: [
											jsx('span', {
												style: { fontSize: '12px', fontWeight: 500 },
												children: 'Dry Run Mode',
											}),
											jsx('span', {
												style: {
													fontSize: '11px',
													color: 'var(--ui-text-tertiary)',
													marginLeft: '6px',
												},
												children: '(scan & preview without modifying database)',
											}),
										],
									}),
								],
							}),
							jsx('code', {
								style: {
									fontSize: '11px',
									padding: '4px 8px',
									borderRadius: '4px',
									background: 'var(--ui-bg-primary)',
									border: '1px solid var(--ui-stroke-secondary)',
									color: 'var(--ui-text-secondary)',
									wordBreak: 'break-all',
								},
								children: doccCommand,
							}),
						],
					}),
				],
			}),

			// Quick Sync Cards Grid
			jsxs('div', {
				style: {
					display: 'grid',
					gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
					gap: '12px',
				},
				children: cliCards.map((card) =>
					jsxs(
						'div',
						{
							style: {
								display: 'flex',
								flexDirection: 'column',
								justifyContent: 'space-between',
								gap: '10px',
								padding: '14px',
								borderRadius: '6px',
								background: 'var(--ui-bg-secondary)',
								border: '1px solid var(--ui-stroke-secondary)',
							},
							children: [
								jsxs('div', {
									children: [
										jsxs('div', {
											style: {
												display: 'flex',
												alignItems: 'center',
												gap: '6px',
												marginBottom: '4px',
											},
											children: [
												jsx(Codicon, {
													name: card.icon,
													style: { color: 'var(--ui-accent)' },
												}),
												jsx('strong', {
													style: { fontSize: '13px' },
													children: card.title,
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
											children: card.desc,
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
										jsx(Badge, {
											variant: card.badgeVariant,
											children: card.badgeText,
										}),
										jsx(CopyButton, {
											text: card.command,
											children: 'Copy Command',
										}),
									],
								}),
							],
						},
						card.id,
					),
				),
			}),
		],
	});
}
