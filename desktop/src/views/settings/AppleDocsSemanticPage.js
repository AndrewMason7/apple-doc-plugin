/**
 * Apple Developer Documentation — Hermes Native Settings Page
 */

import { jsx } from 'react/jsx-runtime';
import { ScrollArea } from '@hermes/plugin-sdk';
import { AppleDocsSettingsView } from '../../components/AppleDocsSettingsView.js';

export function AppleDocsSemanticPage({ ctx }) {
	return jsx('div', {
		className:
			'h-full w-full flex flex-col overflow-hidden bg-(--ui-bg-primary) text-(--ui-text-primary)',
		children: jsx(ScrollArea, {
			className: 'flex-1 min-h-0 w-full',
			children: jsx(AppleDocsSettingsView, { ctx }),
		}),
	});
}
