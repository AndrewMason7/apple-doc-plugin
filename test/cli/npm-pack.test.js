import assert from 'node:assert';
import test from 'node:test';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { ensureRuntimeDbSeeded } from '../../dist/server/db/db-path.js';

test('npm pack: tarball bundle meets size ceiling and file allowlist', () => {
	ensureRuntimeDbSeeded();
	const output = execSync('npm pack --dry-run --json', { encoding: 'utf8' });
	const parsed = JSON.parse(output);
	const packInfo = Array.isArray(parsed)
		? parsed[0]
		: parsed.name
			? parsed
			: Object.values(parsed)[0];

	assert.strictEqual(packInfo.name, 'apple-doc-plugin');
	assert.ok(
		packInfo.size < 75 * 1024 * 1024,
		`Tarball size ${packInfo.size} exceeds 75 MB limit`,
	);

	const filenames = packInfo.files.map((f) => f.path);

	// Required plain-text lexical corpus shards (zero binary SQLite DBs in tarball)
	assert.ok(
		filenames.includes('hermes/data/corpus.manifest.json'),
		'Missing corpus manifest',
	);
	assert.ok(
		filenames.includes('hermes/data/symbols-01.jsonl.gz'),
		'Missing gzipped JSONL corpus shard',
	);
	assert.ok(
		!filenames.some((f) => f.endsWith('.db') || f.endsWith('.db.gz')),
		'Published tarball must ship zero binary .db or .db.gz files',
	);
	assert.ok(filenames.includes('assets/logo.png'), 'Missing asset logo');
	assert.ok(filenames.includes('dist/index.js'), 'Missing entrypoint');
	assert.ok(filenames.includes('plugin.json'), 'Missing plugin.json manifest');
	assert.ok(
		filenames.includes('mcp_config.json'),
		'Missing mcp_config.json MCP config',
	);
	assert.ok(
		filenames.includes('skills/apple-docs/SKILL.md'),
		'Missing skill definition',
	);
	assert.ok(filenames.includes('rules/AGENTS.md'), 'Missing rules definition');
	assert.ok(
		filenames.includes('rules/swift-modernization.md'),
		'Missing glob-scoped Swift modernization rule',
	);
	assert.ok(
		filenames.includes('agents/apple-api-architect.md'),
		'Missing bundled Antigravity subagent',
	);
	assert.ok(filenames.includes('LICENSE'), 'Missing LICENSE');
	assert.ok(filenames.includes('README.md'), 'Missing README.md');

	// Excluded development and runtime-hydrated files
	assert.ok(
		!filenames.some((f) => f.includes('runtime.db')),
		'Included runtime-hydrated SQLite database in published tarball',
	);
	assert.ok(
		!filenames.some((f) => f.startsWith('test/')),
		'Included test files',
	);
	assert.ok(
		!filenames.some((f) => f.endsWith('.bak')),
		'Included backup files',
	);
	assert.ok(!filenames.some((f) => f.includes('.env')), 'Included .env file');
	assert.ok(
		!filenames.some((f) => f.startsWith('scripts/')),
		'Included scripts directory in published tarball',
	);
});
