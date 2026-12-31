import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { chmodExecutable } from '../../scripts/chmod-executable.mjs';
import { validateAntigravityPluginReport } from '../../scripts/validate-plugin-strict.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../..',
);
const {
	buildChildEnv,
	expandLauncherDbPath,
	resolveBootstrapStateDir,
} = require(path.join(REPO_ROOT, 'bin/launcher.cjs'));

const ANTIGRAVITY_BYTE_CAP = 24_000;

function hasAgyCli() {
	try {
		execFileSync('agy', ['plugin', 'validate', '--help'], {
			stdio: 'ignore',
		});
		return true;
	} catch {
		return false;
	}
}

function extractFrontmatter(markdown, label) {
	const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	assert.ok(
		match,
		`${label} must begin with YAML frontmatter enclosed in --- fences`,
	);
	return match[1];
}

function extractReferenceLinks(markdown) {
	const links = [];
	const regex = /\[[^\]]+\]\((references\/[^)#\s]+)(?:#[^)]+)?\)/g;
	for (const match of markdown.matchAll(regex)) {
		links.push(match[1]);
	}
	return [...new Set(links)];
}

function makeValidAgyReport(overrides = {}) {
	return {
		dir: '.',
		manifest: 'plugin.json',
		name: 'apple-doc-plugin',
		agentPluginsSpec: false,
		components: {
			agents: 1,
			hooks: 0,
			mcpServers: 1,
			rules: 2,
			sidecars: 0,
			skills: 1,
			themes: 0,
		},
		findings: [
			{
				severity: 'warning',
				file: 'AGENTS.md',
				message:
					'never loaded: plugins load rules only from rules/. Move it to rules/AGENTS.md',
			},
		],
		...overrides,
	};
}

test('plugin.json conforms to native Antigravity v1 schema and iOS 27.4 metadata', () => {
	const manifestPath = path.join(REPO_ROOT, 'plugin.json');
	const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

	assert.strictEqual(
		manifest.$schema,
		'https://antigravity.google/schemas/v1/plugin.json',
		'plugin.json must declare native Antigravity v1 schema so mcp_config.json loads',
	);
	assert.strictEqual(manifest.name, 'apple-doc-plugin');
	assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
	assert.strictEqual(manifest.displayName, 'Apple Developer Documentation');
	assert.match(manifest.description, /118,255/);
	assert.match(manifest.description, /49/);
	assert.doesNotMatch(manifest.description, /multimodal UI layout previews/i);

	assert.ok(
		fs.existsSync(path.join(REPO_ROOT, manifest.logo)),
		`Bundled logo "${manifest.logo}" must exist on disk`,
	);

	assert.ok(Array.isArray(manifest.suggestedPrompts));
	assert.strictEqual(
		manifest.suggestedPrompts.length,
		3,
		'Antigravity UI cards recommend exactly 3 starter prompts',
	);
	for (const prompt of manifest.suggestedPrompts) {
		assert.ok(typeof prompt === 'string' && prompt.trim().length > 15);
		assert.doesNotMatch(
			prompt,
			/iOS 18\b/i,
			`suggestedPrompts must not reference stale iOS 18: "${prompt}"`,
		);
	}
	assert.ok(
		manifest.suggestedPrompts.some((p) =>
			/FoundationModels|@Generable/i.test(p),
		),
		'suggestedPrompts should highlight modern FoundationModels',
	);

	assert.strictEqual(
		manifest.repository,
		'https://github.com/AndrewMason7/apple-doc-plugin',
	);
	assert.ok(Array.isArray(manifest.keywords));
	for (const kw of [
		'visionos',
		'swiftdata',
		'foundation-models',
		'app-intents',
	]) {
		assert.ok(
			manifest.keywords.includes(kw),
			`plugin.json keywords should include "${kw}"`,
		);
	}
});

test('mcp_config.json uses ${PLUGIN_ROOT}, marks only primary hot-path tools eager, and avoids blocking variables', () => {
	const mcpConfigPath = path.join(REPO_ROOT, 'mcp_config.json');
	const mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8'));

	const server = mcpConfig?.mcpServers?.['apple-docs'];
	assert.ok(server, 'mcpServers["apple-docs"] must be defined');
	assert.strictEqual(server.command, 'node');
	assert.deepStrictEqual(server.args, ['${PLUGIN_ROOT}/bin/launcher.cjs']);
	assert.strictEqual(
		server.variables,
		undefined,
		'Offline-first plugin must not declare MCP variables that force disabled install state',
	);

	assert.deepStrictEqual(server.tools, {
		semantic_search: { eager: true },
		get_documentation: { eager: true },
	});
	assert.strictEqual(
		server.tools.search_symbols,
		undefined,
		'search_symbols must remain lazy to minimize per-turn eager tool token overhead',
	);

	// Verify every eager tool name matches a real tool registered in src/server/tools.ts
	const toolsSource = fs.readFileSync(
		path.join(REPO_ROOT, 'src/server/tools.ts'),
		'utf8',
	);
	for (const toolName of Object.keys(server.tools)) {
		assert.ok(
			toolsSource.includes(`name: '${toolName}'`),
			`Eager tool "${toolName}" must exist in src/server/tools.ts`,
		);
	}
});

test('package.json uses cross-platform build:ts and strict plugin validation scripts', () => {
	const pkg = JSON.parse(
		fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
	);
	assert.strictEqual(
		pkg.scripts['build:ts'],
		'tsc && node scripts/chmod-executable.mjs dist/index.js',
	);
	assert.strictEqual(
		pkg.scripts['plugin:validate:strict'],
		'node scripts/validate-plugin-strict.mjs',
	);

	const chmodCalls = [];
	const mockChmod = (target, mode) => chmodCalls.push({ target, mode });
	assert.strictEqual(
		chmodExecutable(['dist/index.js'], {
			platform: 'win32',
			chmodSync: mockChmod,
		}),
		false,
	);
	assert.deepStrictEqual(chmodCalls, []);

	assert.strictEqual(
		chmodExecutable(['dist/index.js'], {
			platform: 'darwin',
			chmodSync: mockChmod,
		}),
		true,
	);
	assert.deepStrictEqual(chmodCalls, [
		{ target: 'dist/index.js', mode: 0o755 },
	]);
});

test('validateAntigravityPluginReport enforces all 4 components, metadata, and findings strictly', () => {
	const valid = makeValidAgyReport();
	assert.strictEqual(validateAntigravityPluginReport(valid), valid);

	for (const [component, badValue] of [
		['agents', 0],
		['rules', 0],
		['rules', 1],
		['skills', 0],
		['mcpServers', 0],
	]) {
		const report = makeValidAgyReport({
			components: { ...valid.components, [component]: badValue },
		});
		assert.throws(
			() => validateAntigravityPluginReport(report),
			new RegExp(`components\\.${component}`),
			`Expected validation to fail when components.${component} is ${badValue}`,
		);
	}

	assert.throws(
		() =>
			validateAntigravityPluginReport(
				makeValidAgyReport({ name: 'wrong-plugin' }),
			),
		/report\.name/,
	);
	assert.throws(
		() =>
			validateAntigravityPluginReport(
				makeValidAgyReport({ agentPluginsSpec: true }),
			),
		/agentPluginsSpec/,
	);
	assert.throws(
		() =>
			validateAntigravityPluginReport(
				makeValidAgyReport({
					findings: [
						{ severity: 'error', file: 'plugin.json', message: 'bad schema' },
					],
				}),
			),
		/Unexpected validation findings/,
	);
	assert.throws(
		() =>
			validateAntigravityPluginReport(
				makeValidAgyReport({
					findings: [
						{
							severity: 'warning',
							file: 'skills/apple-docs/SKILL.md',
							message: 'unexpected warning',
						},
					],
				}),
			),
		/Unexpected validation findings/,
	);
});

test('rules/AGENTS.md and rules/swift-modernization.md reflect iOS 27.4 / 118,255 symbols and stay compact', () => {
	const alwaysOnPath = path.join(REPO_ROOT, 'rules/AGENTS.md');
	const alwaysOn = fs.readFileSync(alwaysOnPath, 'utf8');
	const alwaysOnBytes = Buffer.byteLength(alwaysOn, 'utf8');
	assert.ok(
		alwaysOnBytes < ANTIGRAVITY_BYTE_CAP,
		'rules/AGENTS.md must stay under Antigravity 24,000-byte per-rule limit',
	);
	assert.ok(
		alwaysOnBytes <= 1_800,
		`rules/AGENTS.md (${alwaysOnBytes} B) should stay slim to minimize always-on prompt overhead`,
	);
	assert.match(alwaysOn, /118,255/);
	assert.match(alwaysOn, /49 frameworks/i);
	assert.match(alwaysOn, /iOS 27\.4/);
	assert.match(alwaysOn, /Search Mode/);
	assert.match(alwaysOn, /semantic_search/);
	assert.match(alwaysOn, /search_symbols/);
	assert.match(alwaysOn, /get_documentation/);
	assert.match(alwaysOn, /concise:\s*true/);
	assert.match(alwaysOn, /apple-api-architect/);
	assert.doesNotMatch(alwaysOn, /95,899/);
	assert.doesNotMatch(alwaysOn, /25 indexed frameworks/i);
	assert.doesNotMatch(alwaysOn, /19,473/);

	const globRulePath = path.join(REPO_ROOT, 'rules/swift-modernization.md');
	assert.ok(
		fs.existsSync(globRulePath),
		'rules/swift-modernization.md glob-scoped rule must exist',
	);
	const globRule = fs.readFileSync(globRulePath, 'utf8');
	assert.ok(
		Buffer.byteLength(globRule, 'utf8') < ANTIGRAVITY_BYTE_CAP,
		'rules/swift-modernization.md must stay under Antigravity 24,000-byte limit',
	);
	const globFrontmatter = extractFrontmatter(
		globRule,
		'rules/swift-modernization.md',
	);
	assert.match(globFrontmatter, /^trigger:\s*glob$/m);
	// Antigravity requires globs to be a comma-separated string, never a YAML array
	assert.match(
		globFrontmatter,
		/^globs:\s*['"]\*\*\/\*\.swift,\s*\*\*\/Package\.swift/m,
		'globs frontmatter must be a comma-separated string',
	);
	assert.match(globRule, /FoundationModels/);
	assert.match(globRule, /@Generable/);
	assert.match(globRule, /AppIntents/);
	assert.match(globRule, /@Observable/);
	assert.match(globRule, /SwiftData/);
});

test('agents/apple-api-architect.md defines a valid read-only Apple API subagent', () => {
	const agentPath = path.join(REPO_ROOT, 'agents/apple-api-architect.md');
	assert.ok(
		fs.existsSync(agentPath),
		'agents/apple-api-architect.md bundled subagent must exist',
	);
	const content = fs.readFileSync(agentPath, 'utf8');
	const frontmatter = extractFrontmatter(
		content,
		'agents/apple-api-architect.md',
	);
	assert.match(frontmatter, /^name:\s*apple-api-architect$/m);
	assert.match(frontmatter, /^inheritMcp:\s*true$/m);
	assert.match(frontmatter, /^\s*-\s*skills\/apple-docs$/m);
	assert.match(frontmatter, /^\s*-\s*read_file$/m);
	assert.match(frontmatter, /^\s*-\s*send_message$/m);

	assert.match(content, /NEVER invoke mutating/i);
	assert.match(content, /semantic_search/);
	assert.match(content, /get_documentation/);
});

test('skills/apple-docs/SKILL.md and references stay slim, valid, and byte-identical in hermes/', () => {
	const rootSkillDir = path.join(REPO_ROOT, 'skills/apple-docs');
	const hermesSkillDir = path.join(REPO_ROOT, 'hermes/skills/apple-docs');
	const rootSkillPath = path.join(rootSkillDir, 'SKILL.md');
	const hermesSkillPath = path.join(hermesSkillDir, 'SKILL.md');

	assert.strictEqual(
		fs.lstatSync(hermesSkillPath).isSymbolicLink(),
		false,
		'hermes/skills/apple-docs/SKILL.md must be a real file, not a symlink',
	);

	const rootSkill = fs.readFileSync(rootSkillPath, 'utf8');
	const hermesSkill = fs.readFileSync(hermesSkillPath, 'utf8');

	assert.strictEqual(
		rootSkill,
		hermesSkill,
		'root SKILL.md and hermes SKILL.md must be byte-identical',
	);

	const skillFrontmatter = extractFrontmatter(
		rootSkill,
		'skills/apple-docs/SKILL.md',
	);
	assert.match(skillFrontmatter, /^name:\s*apple-docs$/m);
	assert.match(skillFrontmatter, /^description:\s*.+/m);

	const skillBytes = Buffer.byteLength(rootSkill, 'utf8');
	assert.ok(
		skillBytes < ANTIGRAVITY_BYTE_CAP,
		`SKILL.md (${skillBytes} B) must stay under Antigravity 24,000-byte cap`,
	);
	assert.ok(
		skillBytes < 16_000,
		`SKILL.md (${skillBytes} B) should stay slim with Quick Starts extracted into references/quick-starts.md`,
	);
	assert.match(rootSkill, /FoundationModels/);
	assert.match(rootSkill, /embed-index:batch/);
	assert.doesNotMatch(
		rootSkill,
		/bundled in `assets\/`, gzip \+ SHA-256/,
		'SKILL.md must not claim gitignored vector bundle is shipped in assets/',
	);

	const rootLinks = extractReferenceLinks(rootSkill);
	const hermesLinks = extractReferenceLinks(hermesSkill);
	assert.deepStrictEqual(hermesLinks, rootLinks);
	for (const expectedLink of [
		'references/quick-starts.md',
		'references/modern-apis.md',
		'references/migration.md',
	]) {
		assert.ok(
			rootLinks.includes(expectedLink),
			`SKILL.md must link ${expectedLink}`,
		);
	}

	assert.strictEqual(
		fs.lstatSync(path.join(hermesSkillDir, 'references')).isSymbolicLink(),
		false,
		'hermes/skills/apple-docs/references must be a real directory, not a symlink',
	);

	for (const relLink of rootLinks) {
		const rootRef = path.join(rootSkillDir, relLink);
		const hermesRef = path.join(hermesSkillDir, relLink);
		assert.ok(
			fs.existsSync(rootRef),
			`Referenced file missing under skills/apple-docs/: ${relLink}`,
		);
		assert.ok(
			fs.existsSync(hermesRef),
			`Referenced file missing under hermes/skills/apple-docs/: ${relLink}`,
		);
		assert.strictEqual(
			fs.lstatSync(hermesRef).isSymbolicLink(),
			false,
			`hermes/skills/apple-docs/${relLink} must not be a symlink`,
		);
		assert.ok(
			fs.readFileSync(rootRef).equals(fs.readFileSync(hermesRef)),
			`hermes/skills/apple-docs/${relLink} must match skills/apple-docs/${relLink} byte-for-byte`,
		);
	}
});

test('bin/launcher.cjs isolates npm child env and handles read-only pluginRoot via PLUGIN_DATA', () => {
	const childEnv = buildChildEnv({
		PATH: '/usr/bin',
		HOME: '/Users/test',
		GEMINI_API_KEY: 'secret-gemini-key',
		PLUGIN_DATA: '/var/agy/plugin-data',
		NODE_OPTIONS: '--inspect',
	});
	assert.strictEqual(childEnv.PATH, '/usr/bin');
	assert.strictEqual(childEnv.GEMINI_API_KEY, undefined);
	assert.strictEqual(childEnv.PLUGIN_DATA, undefined);
	assert.strictEqual(childEnv.NODE_OPTIONS, undefined);

	assert.strictEqual(
		expandLauncherDbPath('${PLUGIN_DATA}/runtime.db', {
			root: '/opt/plugin',
			env: { PLUGIN_DATA: '/var/agy/data' },
		}),
		'/var/agy/data/runtime.db',
	);
	assert.strictEqual(
		expandLauncherDbPath('${PLUGIN_ROOT}/data/seed.db', {
			root: '/opt/plugin',
			env: { PLUGIN_ROOT: '/custom/root' },
		}),
		'/custom/root/data/seed.db',
	);

	const tmpPluginData = fs.mkdtempSync(
		path.join(os.tmpdir(), 'agy-launcher-state-'),
	);
	try {
		const stateDir = resolveBootstrapStateDir({
			root: '/readonly/plugin-root',
			env: { PLUGIN_DATA: tmpPluginData },
			writableCheck: (dir) => dir === tmpPluginData,
		});
		assert.strictEqual(stateDir, tmpPluginData);
	} finally {
		fs.rmSync(tmpPluginData, { recursive: true, force: true });
	}
});

test(
	'agy plugin validate discovers 1 MCP server, 1 skill, 2 rules, and 1 agent with zero unexpected warnings',
	{ skip: !hasAgyCli() },
	() => {
		const raw = execFileSync(
			'agy',
			['plugin', 'validate', '--json', REPO_ROOT],
			{
				encoding: 'utf8',
			},
		);
		const report = JSON.parse(raw);
		validateAntigravityPluginReport(report);
	},
);
