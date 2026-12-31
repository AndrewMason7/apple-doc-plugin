/**
 * Apple Developer Documentation Studio — Semantic Search Settings Page
 */

import { jsx, jsxs } from 'react/jsx-runtime';
import { Badge, Button, Codicon, ScrollArea } from '@hermes/plugin-sdk';
import { STUDIO_ROUTE } from '../../data/constants.js';
import { safeHaptic, safeNavigate } from '../../services/host-bridge.js';
import { AppleDocsBrandMark } from '../../components/AppleDocsBrandMark.js';
import { SemanticConfigView } from '../../components/SemanticConfigView.js';

export function AppleDocsSemanticPage({ ctx, inSettings = false }) {
	const handleBack = () => {
		safeHaptic('tap');
		safeNavigate(STUDIO_ROUTE);
	};

	return jsxs('div', {
		className: 'h-full w-full flex flex-col overflow-hidden',
		style: {
			display: 'flex',
			flexDirection: 'column',
			height: '100%',
			width: '100%',
			overflow: 'hidden',
			background: 'var(--ui-bg-primary)',
			color: 'var(--ui-text-primary)',
		},
		children: [
			// Top Page Header (when accessed via full route)
			!inSettings &&
				jsxs('header', {
					style: {
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'space-between',
						padding: '16px 24px',
						borderBottom: '1px solid var(--ui-stroke-secondary)',
						background: 'var(--ui-bg-secondary)',
					},
					children: [
						jsxs('div', {
							style: { display: 'flex', alignItems: 'center', gap: '16px' },
							children: [
								jsx(Button, {
									variant: 'ghost',
									size: 'sm',
									onClick: handleBack,
									children: jsxs('span', {
										style: {
											display: 'flex',
											alignItems: 'center',
											gap: '6px',
										},
										children: [
											jsx(Codicon, { name: 'arrow-left' }),
											'Back to Studio',
										],
									}),
								}),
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
												gap: '8px',
											},
											children: [
												jsx(AppleDocsBrandMark, {
													size: 24,
												}),
												jsx('h1', {
													style: {
														margin: 0,
														fontSize: '18px',
														fontWeight: 700,
													},
													children: 'Semantic Search & Embeddings',
												}),
												jsx(Badge, {
													variant: 'default',
													children: 'v1.1.0',
												}),
												jsx(Badge, {
													variant: 'outline',
													children: '118.3k Symbols',
												}),
											],
										}),
										jsx('p', {
											style: {
												margin: 0,
												fontSize: '12px',
												color: 'var(--ui-text-secondary)',
											},
											children:
												'Configure in-process local EmbeddingGemma 2, Gemini API, MRL vector dimensions, and hybrid RRF fusion.',
										}),
									],
								}),
							],
						}),
					],
				}),

			// Main Scrollable Config View
			jsx(ScrollArea, {
				className: 'flex-1 min-h-0 w-full',
				style: { flex: 1, minHeight: 0, width: '100%' },
				children: jsx(SemanticConfigView, { ctx }),
			}),
		],
	});
}
