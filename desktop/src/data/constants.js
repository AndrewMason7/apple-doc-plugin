/**
 * Apple Developer Documentation — Desktop Constants
 */

export const PLUGIN_ID = 'apple-doc-plugin';
export const STUDIO_ROUTE = '/apple-docs';
export const SEMANTIC_ROUTE =
	'/settings?tab=plugins&plugin=apple-doc-plugin&ppage=semantic-search';

export const TOP_FRAMEWORK_PILLS = [
	'',
	'SwiftUI',
	'SwiftData',
	'Observation',
	'Foundation',
	'UIKit',
	'AppKit',
	'Security',
	'StoreKit',
	'Vision',
];

export const QUICK_PILL_FRAMEWORKS = [
	'',
	'SwiftUI',
	'FoundationModels',
	'SwiftData',
	'UIKit',
];

export const DEFAULT_DOCK_PREFS = {
	defaultPlatform: '',
	liveEnrichment: true,
	semanticSearch: true,
	maxResults: 20,
};

export const PLATFORM_FILTER_OPTIONS = [
	{ id: '', label: 'All Platforms' },
	{ id: 'iOS', label: 'iOS' },
	{ id: 'macOS', label: 'macOS' },
	{ id: 'visionOS', label: 'visionOS' },
	{ id: 'watchOS', label: 'watchOS' },
];

export const RESULT_LIMIT_OPTIONS = [
	{ id: '15', label: '15' },
	{ id: '20', label: '20' },
	{ id: '50', label: '50' },
];

export const HOME_IDIOM_SHORTCUTS = [
	{
		idiom: 'useEffect',
		ecosystem: 'React',
		swiftTarget: '.task(id:)',
		query: 'useEffect',
	},
	{
		idiom: 'localStorage',
		ecosystem: 'Web',
		swiftTarget: '@AppStorage',
		query: 'localStorage',
	},
	{
		idiom: 'ObservableObject',
		ecosystem: 'Swift',
		swiftTarget: '@Observable',
		query: '@Observable',
	},
	{
		idiom: 'flexbox / grid',
		ecosystem: 'CSS',
		swiftTarget: 'LazyVGrid / HStack',
		query: 'LazyVGrid',
	},
];

export const HOME_EXPLORE_FRAMEWORKS = [
	'FoundationModels',
	'SwiftUI',
	'SwiftData',
	'Observation',
	'RealityKit',
	'AppIntents',
	'Charts',
	'Testing',
];
