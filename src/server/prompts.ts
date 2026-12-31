import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
	ListPromptsRequestSchema,
	GetPromptRequestSchema,
	McpError,
	ErrorCode,
} from '@modelcontextprotocol/sdk/types.js';
import {
	formatCodeFence,
	stripInvisibleChars,
} from '../apple-client/docc-formatter.js';
import { logger } from './logger.js';

const MAX_PROMPT_ARG_LENGTH = 65_536;

interface PromptMessage {
	role: 'user';
	content: {
		type: 'text';
		text: string;
	};
}

interface PromptDefinition {
	name: string;
	description: string;
	arguments: Array<{
		name: string;
		description: string;
		required: boolean;
	}>;
	buildLines: (args: Record<string, string>) => string[];
}

const buildUserMessage = (lines: string[]): PromptMessage[] => [
	{
		role: 'user',
		content: {
			type: 'text',
			text: lines.join('\n'),
		},
	},
];

const PROMPT_DEFINITIONS: PromptDefinition[] = [
	{
		name: 'modernize-navigation',
		description:
			'Migrate legacy SwiftUI NavigationView to modern NavigationStack or NavigationSplitView with type-safe NavigationPath and navigationDestination.',
		arguments: [
			{
				name: 'code',
				description:
					'SwiftUI view source code containing legacy NavigationView',
				required: true,
			},
		],
		buildLines: (args) => [
			'You are an expert Apple platforms engineer specializing in modern SwiftUI and Swift 6.2.',
			'Refactor the legacy SwiftUI code below from deprecated `NavigationView` to `NavigationStack` or `NavigationSplitView`, verifying signatures via `get_documentation`.',
			'',
			'### Guidelines:',
			'1. Replace `NavigationView` with `NavigationStack(path: $path)` for stack navigation or `NavigationSplitView` for multi-column layouts.',
			'2. Replace `NavigationLink(destination: ...)` with `NavigationLink(value: ...)` paired with `.navigationDestination(for: DestinationType.self)`.',
			'3. Ensure destinations use Hashable value models and preserve `.navigationTitle` and `.toolbar` modifiers.',
			'',
			'### Legacy Code:',
			formatCodeFence(args.code, 'swift'),
		],
	},
	{
		name: 'scaffold-swiftdata',
		description:
			'Scaffold a Swift 6.2 SwiftData architecture including @Model classes, @Relationship rules, ModelContainer setup, and SwiftUI @Query / #Predicate views.',
		arguments: [
			{
				name: 'entities',
				description:
					'Description of data entities, attributes, relationships, and persistence requirements',
				required: true,
			},
		],
		buildLines: (args) => [
			'You are an expert Apple platforms engineer specializing in SwiftData and Swift 6.2 strict concurrency.',
			'Verify SwiftData macros and types via `semantic_search` / `get_documentation` (framework: "SwiftData") and scaffold a production-ready persistence layer for the entities below.',
			'',
			'### Requirements:',
			args.entities,
			'',
			'### Scaffolding Guidelines:',
			'1. Define models using `@Model final class ...` with `@Attribute(.unique)` and explicit `@Relationship(deleteRule: ...)` where appropriate.',
			'2. Configure `.modelContainer(for: ...)` on the SwiftUI `WindowGroup` or `@main App`.',
			'3. Include a SwiftUI view demonstrating `@Query` with `#Predicate` filtering and `@Environment(\\.modelContext)`.',
		],
	},
	{
		name: 'scaffold-foundation-models',
		description:
			'Scaffold an on-device iOS 27.4 FoundationModels workflow using LanguageModelSession, @Generable structured output, @Guide constraints, and Tool calling.',
		arguments: [
			{
				name: 'useCase',
				description:
					'Description of the on-device generative AI feature, structured output fields, and any local tools to expose',
				required: true,
			},
		],
		buildLines: (args) => [
			'You are an expert Apple platforms engineer specializing in on-device intelligence with the `FoundationModels` framework (iOS 27.4).',
			'First verify exact declarations using `semantic_search` and `get_documentation` scoped to `framework: "FoundationModels"` (`SystemLanguageModel`, `LanguageModelSession`, `@Generable`, `@Guide`, `Tool`), then scaffold the workflow below.',
			'',
			'### Feature Use Case:',
			args.useCase,
			'',
			'### Implementation Guidelines:',
			'1. Check model availability via `SystemLanguageModel.default.availability` with graceful fallback UI states.',
			'2. Define type-safe outputs with `@Generable` structs/enums and `@Guide` field constraints rather than manual JSON parsing.',
			'3. Drive generation from an `@Observable @MainActor` view model holding a `LanguageModelSession`.',
		],
	},
	{
		name: 'translate-idiom',
		description:
			'Translate a React, Web/CSS, or Android UI/state/storage pattern into idiomatic Swift 6.2 and SwiftUI grounded in Apple DocC.',
		arguments: [
			{
				name: 'pattern',
				description:
					'The foreign framework hook, API, CSS rule, or architectural pattern (e.g. "useEffect cleanup", "SharedPreferences", "display: flex")',
				required: true,
			},
			{
				name: 'sourcePlatform',
				description:
					'Optional source ecosystem name (e.g. "React", "Web/CSS", "Android", "Flutter")',
				required: false,
			},
		],
		buildLines: (args) => {
			const source =
				args.sourcePlatform?.trim().replace(/\n+/g, ' ') ||
				'React / Web / Android';
			return [
				`Translate the following ${source} pattern into idiomatic Swift 6.2 / SwiftUI on iOS 27.4:`,
				'',
				`Pattern: ${args.pattern}`,
				'',
				'### Grounding Protocol:',
				'1. Query `semantic_search` with the foreign idiom or behavior so the cross-framework Idiom RRF layer surfaces candidate Apple SDK symbols.',
				'2. Call `get_documentation` (`concise: true`) on the top Apple symbols to verify exact declarations and platform availability.',
				'3. Explain the mental-model mapping (lifecycle, state invalidation, concurrency) and provide a concise, idiomatic Swift code example.',
			];
		},
	},
	{
		name: 'audit-deprecation',
		description:
			'Audit Swift/SwiftUI/UIKit/AppKit code for deprecated Apple platform APIs and recommend verified Swift 6.2 and iOS 27.4 replacements.',
		arguments: [
			{
				name: 'code',
				description:
					'Swift source code to audit for deprecations and legacy patterns',
				required: true,
			},
		],
		buildLines: (args) => [
			'You are an expert Apple platforms code reviewer and API modernization specialist.',
			'Audit the Swift source code below for deprecated Apple platform APIs and legacy patterns, verifying every replacement via `semantic_search` and `get_documentation`.',
			'',
			'### Specific Anti-Patterns to Audit:',
			'- `NavigationView` -> `NavigationStack` / `NavigationSplitView`',
			'- `ObservableObject` / `@Published` / `@StateObject` -> `@Observable` / `@Bindable` / `@State` (`Observation`)',
			'- Single-parameter `.onChange(of:) { newValue in }` -> two-parameter `{ oldValue, newValue in }` or zero-parameter `{ }`',
			'- Core Data boilerplate -> `SwiftData` (`@Model`, `@Query`, `#Predicate`) where appropriate',
			'- Completion handler closures / manual `DispatchQueue` -> Swift 6.2 `async`/`await`, `Task`, `@MainActor`',
			'- Legacy `XCTestCase` unit assertions -> Swift `Testing` (`@Test`, `#expect`, `#require`)',
			'',
			'### Target Code:',
			formatCodeFence(args.code, 'swift'),
			'',
			'For each finding, report the symbol, deprecation rationale, verified DocC replacement signature, and refactored snippet.',
		],
	},
];

export function registerPrompts(server: Server): void {
	server.setRequestHandler(ListPromptsRequestSchema, async () => ({
		prompts: PROMPT_DEFINITIONS.map(
			({ name, description, arguments: args }) => ({
				name,
				description,
				arguments: args,
			}),
		),
	}));

	server.setRequestHandler(GetPromptRequestSchema, async (request) => {
		const { name, arguments: promptArgs = {} } = request.params;
		const definition = PROMPT_DEFINITIONS.find((p) => p.name === name);

		if (!definition) {
			logger.warn(`Prompt not found: ${name}`);
			throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${name}`);
		}

		const sanitizedArgs: Record<string, string> = {};
		for (const argSpec of definition.arguments) {
			const rawValue = promptArgs[argSpec.name];
			if (rawValue !== undefined && typeof rawValue !== 'string') {
				throw new McpError(
					ErrorCode.InvalidParams,
					`Prompt argument "${argSpec.name}" must be a string`,
				);
			}

			if (rawValue && rawValue.length > MAX_PROMPT_ARG_LENGTH) {
				throw new McpError(
					ErrorCode.InvalidParams,
					`Prompt argument "${argSpec.name}" exceeds maximum length of ${MAX_PROMPT_ARG_LENGTH} characters`,
				);
			}

			const cleaned = rawValue ? stripInvisibleChars(rawValue) : '';
			if (argSpec.required && !cleaned.trim()) {
				throw new McpError(
					ErrorCode.InvalidParams,
					`Missing required prompt argument: "${argSpec.name}" for prompt "${name}"`,
				);
			}

			sanitizedArgs[argSpec.name] = cleaned;
		}

		return {
			description: definition.description,
			messages: buildUserMessage(definition.buildLines(sanitizedArgs)),
		};
	});
}
