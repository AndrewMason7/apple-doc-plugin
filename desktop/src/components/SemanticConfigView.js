/**
 * Apple Developer Documentation Studio — Semantic Search Configuration View
 *
 * Orchestrator component adhering to strict Separation of Concerns (SoC).
 * State management, host bridging, and subcomponent composition.
 */

import { useEffect, useMemo, useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import { useQuery } from '@hermes/plugin-sdk';
import { PLUGIN_ID } from '../data/constants.js';
import {
	generateEnvSnippet,
	generateMcpConfigSnippet,
	loadSemanticConfig,
	resetSemanticConfig,
	saveSemanticConfig,
	subscribeSemanticConfig,
} from '../services/semantic-config-service.js';
import { fetchPluginStatus } from '../services/search-service.js';
import { safeHaptic, safeNotify } from '../services/host-bridge.js';

import { SemanticStatusBanner } from './semantic/SemanticStatusBanner.js';
import { SemanticProviderSection } from './semantic/SemanticProviderSection.js';
import { SemanticDimensionsSection } from './semantic/SemanticDimensionsSection.js';
import { SemanticTuningSection } from './semantic/SemanticTuningSection.js';
import { SemanticSandboxSection } from './semantic/SemanticSandboxSection.js';
import { SemanticIndexingSection } from './semantic/SemanticIndexingSection.js';
import { SemanticExportSection } from './semantic/SemanticExportSection.js';

export function SemanticConfigView({ ctx, stats = null, apiLive = false }) {
	const [config, setConfig] = useState(() => loadSemanticConfig(ctx));
	const [isDirty, setIsDirty] = useState(false);

	useEffect(
		() =>
			subscribeSemanticConfig((nextConfig) => {
				setConfig(nextConfig);
				setIsDirty(false);
			}),
		[],
	);

	const statusQuery = useQuery({
		queryKey: [PLUGIN_ID, 'status'],
		queryFn: ({ signal } = {}) => fetchPluginStatus(ctx, { signal }),
		staleTime: 30_000,
	});

	const activeStats = stats || statusQuery.data?.stats || null;
	const isOnline = Boolean(
		stats !== null ? apiLive : statusQuery.data?.apiLive,
	);

	const updateField = (field, value) => {
		setConfig((prev) => ({ ...prev, [field]: value }));
		setIsDirty(true);
	};

	const handleSave = () => {
		safeHaptic('tap');
		const ok = saveSemanticConfig(ctx, config);
		if (ok) {
			setIsDirty(false);
			safeNotify(
				'Semantic search settings saved to plugin storage.',
				'success',
			);
		} else {
			safeNotify('Settings applied in memory (storage unavailable).', 'info');
		}
	};

	const handleReset = () => {
		safeHaptic('tap');
		const defaults = resetSemanticConfig(ctx);
		setConfig(defaults);
		setIsDirty(false);
		safeNotify('Reset semantic settings to default values.', 'info');
	};

	const envSnippet = useMemo(() => generateEnvSnippet(config), [config]);
	const mcpSnippet = useMemo(() => generateMcpConfigSnippet(config), [config]);

	const vectorCount = activeStats?.semanticItemCount ?? 0;
	const isHybridReady = vectorCount >= (config.minSemanticItems || 100);

	return jsxs('div', {
		style: {
			display: 'flex',
			flexDirection: 'column',
			gap: '20px',
			padding: '20px',
			paddingBottom: '60px',
			maxWidth: '1000px',
			margin: '0 auto',
			color: 'var(--ui-text-primary)',
		},
		children: [
			// Status Summary Banner
			jsx(SemanticStatusBanner, {
				config,
				vectorCount,
				isHybridReady,
				isOnline,
			}),

			// Section 1: Embedding Provider Selection
			jsx(SemanticProviderSection, {
				ctx,
				config,
				updateField,
			}),

			// Section 2: Vector Dimensions (Matryoshka MRL)
			jsx(SemanticDimensionsSection, {
				config,
				updateField,
			}),

			// Section 3: Ranking & Hybrid Fusion (RRF) Dial
			jsx(SemanticTuningSection, {
				config,
				updateField,
			}),

			// Section 4: Live Semantic Search Sandbox (colocated transient query state)
			jsx(SemanticSandboxSection, {
				ctx,
				config,
			}),

			// Section 5: Documentation Indexing & Corpus Sources (colocated DocC input state)
			jsx(SemanticIndexingSection, {
				activeStats,
				vectorCount,
				isHybridReady,
			}),

			// Section 6: Configuration Export & Actions
			jsx(SemanticExportSection, {
				handleReset,
				handleSave,
				isDirty,
				envSnippet,
				mcpSnippet,
			}),
		],
	});
}
