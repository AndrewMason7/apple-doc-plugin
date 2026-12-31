import assert from 'node:assert';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
	cleanJsonComments,
	installMcpServer,
	resolveTargetConfigPath,
} from '../../dist/server/services/installer.js';
import { runInstallerCli } from '../../dist/cli/commands/install.js';

test('cleanJsonComments: strips single-line, multi-line comments, and trailing commas', () => {
	const jsonWithComments = `
  {
    // Single line comment
    "name": "test",
    /* Multi-line
       comment */
    "items": [
      1,
      2,
    ],
  }
  `;
	const cleaned = cleanJsonComments(jsonWithComments);
	const parsed = JSON.parse(cleaned);
	assert.strictEqual(parsed.name, 'test');
	assert.deepStrictEqual(parsed.items, [1, 2]);
});

test('cleanJsonComments: preserves URLs and comments inside strings without corruption', () => {
	const jsonWithUrls = `
  {
    // Server endpoint
    "url": "https://api.example.com/mcp//v1",
    "git": "git://github.com/org/repo.git",
    "note": "/* not a comment */ inside string",
    "trailing": [
      "//not comment",
      "https://another.url",
      123,
    ],
  }
  `;
	const cleaned = cleanJsonComments(jsonWithUrls);
	const parsed = JSON.parse(cleaned);
	assert.strictEqual(parsed.url, 'https://api.example.com/mcp//v1');
	assert.strictEqual(parsed.git, 'git://github.com/org/repo.git');
	assert.strictEqual(parsed.note, '/* not a comment */ inside string');
	assert.strictEqual(parsed.trailing[0], '//not comment');
	assert.strictEqual(parsed.trailing[1], 'https://another.url');
	assert.strictEqual(parsed.trailing[2], 123);
});

test('cleanJsonComments: preserves ",}" and ",]}" inside JSON string literals', () => {
	const jsonWithCommaBraces = `
  {
    "pattern": "a,}",
    "arrayPattern": "b, ]",
    "nestedPattern": "c,]}",
    "escaped": "quote \\" ,} still inside string",
    "items": [
      "keep,}",
      "also,]",
    ],
  }
  `;
	const cleaned = cleanJsonComments(jsonWithCommaBraces);
	const parsed = JSON.parse(cleaned);
	assert.strictEqual(parsed.pattern, 'a,}');
	assert.strictEqual(parsed.arrayPattern, 'b, ]');
	assert.strictEqual(parsed.nestedPattern, 'c,]}');
	assert.strictEqual(parsed.escaped, 'quote " ,} still inside string');
	assert.deepStrictEqual(parsed.items, ['keep,}', 'also,]']);
});

test('resolveTargetConfigPath: correctly resolves across platforms', () => {
	const fakeHome = '/fake/home/user';
	const fakeAppData = 'C:\\fake\\AppData';

	// macOS
	assert.strictEqual(
		resolveTargetConfigPath('claude-desktop', {
			homeDir: fakeHome,
			platform: 'darwin',
		}),
		'/fake/home/user/Library/Application Support/Claude/claude_desktop_config.json',
	);

	// Windows
	assert.strictEqual(
		resolveTargetConfigPath('claude-desktop', {
			appData: fakeAppData,
			platform: 'win32',
		}),
		path.win32.join(fakeAppData, 'Claude', 'claude_desktop_config.json'),
	);

	// Windsurf
	assert.strictEqual(
		resolveTargetConfigPath('windsurf', {
			homeDir: fakeHome,
			platform: 'darwin',
		}),
		'/fake/home/user/.codeium/windsurf/mcp_config.json',
	);

	// Antigravity (defaults to ~/.gemini/config/mcp_config.json)
	assert.strictEqual(
		resolveTargetConfigPath('antigravity', {
			homeDir: fakeHome,
			platform: 'darwin',
		}),
		'/fake/home/user/.gemini/config/mcp_config.json',
	);

	// Antigravity legacy fallback when ~/.gemini/antigravity/mcp_config.json exists and ~/.gemini/config/mcp_config.json does not
	const legacyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-legacy-home-'));
	try {
		const legacyDir = path.join(legacyHome, '.gemini', 'antigravity');
		fs.mkdirSync(legacyDir, { recursive: true });
		const legacyFile = path.join(legacyDir, 'mcp_config.json');
		fs.writeFileSync(legacyFile, '{"mcpServers":{}}');
		assert.strictEqual(
			resolveTargetConfigPath('antigravity', {
				homeDir: legacyHome,
				platform: 'darwin',
			}),
			legacyFile,
		);
	} finally {
		fs.rmSync(legacyHome, { recursive: true, force: true });
	}

	// VSCode macOS
	assert.strictEqual(
		resolveTargetConfigPath('vscode', {
			homeDir: fakeHome,
			platform: 'darwin',
		}),
		'/fake/home/user/Library/Application Support/Code/User/mcp.json',
	);

	// VSCode Windows
	assert.strictEqual(
		resolveTargetConfigPath('vscode', {
			appData: fakeAppData,
			platform: 'win32',
		}),
		path.win32.join(fakeAppData, 'Code', 'User', 'mcp.json'),
	);

	// Injectable pathExists works without touching real filesystem
	assert.strictEqual(
		resolveTargetConfigPath('antigravity', {
			homeDir: fakeHome,
			platform: 'darwin',
			pathExists: (p) =>
				p === '/fake/home/user/.gemini/antigravity/mcp_config.json',
		}),
		'/fake/home/user/.gemini/antigravity/mcp_config.json',
	);
	assert.strictEqual(
		resolveTargetConfigPath('cursor', {
			homeDir: fakeHome,
			platform: 'darwin',
			pathExists: (p) => p === '/fake/home/user/.cursor/mcp.json',
		}),
		'/fake/home/user/.cursor/mcp.json',
	);

	// Unsupported target throws
	assert.throws(() => {
		resolveTargetConfigPath('unsupported-ide');
	}, /Unsupported target/);
});

test('installMcpServer: creates new config file when none exists (defaults to npx mode)', () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'mcp.json');

	const result = installMcpServer({
		target: 'cursor',
		configPath: targetConfig,
	});

	assert.strictEqual(result.createdNew, true);
	assert.strictEqual(result.updatedExisting, false);
	assert.strictEqual(result.serverName, 'apple-docs');
	assert.ok(fs.existsSync(targetConfig));

	const saved = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.ok(saved.mcpServers);
	assert.ok(saved.mcpServers['apple-docs']);
	assert.strictEqual(saved.mcpServers['apple-docs'].command, 'npx');
	assert.deepStrictEqual(saved.mcpServers['apple-docs'].args, [
		'-y',
		'apple-doc-plugin',
	]);
});

test('installMcpServer: mode "local" writes node and launcher.cjs', () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'mcp.json');

	const result = installMcpServer({
		target: 'cursor',
		configPath: targetConfig,
		mode: 'local',
	});

	assert.strictEqual(result.serverConfig.command, 'node');
	assert.ok(result.serverConfig.args[0].includes('launcher.cjs'));

	const saved = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.strictEqual(saved.mcpServers['apple-docs'].command, 'node');
	assert.ok(saved.mcpServers['apple-docs'].args[0].includes('launcher.cjs'));
});

test('installMcpServer: merges into existing config without overwriting peer servers', () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'mcp_config.json');

	const initial = {
		mcpServers: {
			'peer-server': {
				command: 'npx',
				args: ['peer-tool'],
			},
		},
	};
	fs.writeFileSync(targetConfig, JSON.stringify(initial, null, 2));

	const result = installMcpServer({
		target: 'windsurf',
		configPath: targetConfig,
	});

	assert.strictEqual(result.createdNew, false);
	assert.strictEqual(result.updatedExisting, false);

	const updated = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.ok(updated.mcpServers['peer-server'], 'Must preserve peer server');
	assert.ok(updated.mcpServers['apple-docs'], 'Must add apple-docs server');
});

test('installMcpServer: dryRun mode does not modify disk and returns preview', () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'non-existent', 'mcp.json');

	const result = installMcpServer({
		target: 'cursor',
		configPath: targetConfig,
		dryRun: true,
	});

	assert.strictEqual(result.dryRun, true);
	assert.strictEqual(fs.existsSync(targetConfig), false);
	assert.ok(result.configJson.includes('apple-docs'));
});

test('installMcpServer: rejects symlink configPath and writes config + backup with 0600 mode', () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-sec-'));
	try {
		const realFile = path.join(tempDir, 'real.json');
		fs.writeFileSync(realFile, '{"mcpServers":{}}\n');
		const symlinkConfig = path.join(tempDir, 'mcp.json');
		fs.symlinkSync(realFile, symlinkConfig);

		assert.throws(
			() =>
				installMcpServer({
					target: 'cursor',
					configPath: symlinkConfig,
				}),
			/symlink/i,
		);

		// Dangling symlink must also be rejected
		const danglingLink = path.join(tempDir, 'dangling.json');
		fs.symlinkSync(path.join(tempDir, 'does-not-exist.json'), danglingLink);
		assert.throws(
			() =>
				installMcpServer({
					target: 'cursor',
					configPath: danglingLink,
				}),
			/symlink/i,
		);

		// Regular config update writes both config and .bak atomically with 0600 mode
		const result = installMcpServer({
			target: 'cursor',
			configPath: realFile,
		});
		assert.ok(result.backupPath);
		assert.ok(fs.existsSync(result.backupPath));
		if (process.platform !== 'win32') {
			assert.strictEqual(fs.statSync(realFile).mode & 0o777, 0o600);
			assert.strictEqual(fs.statSync(result.backupPath).mode & 0o777, 0o600);
		}
	} finally {
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
});

test('runInstallerCli: --help prints usage and exits 0', async () => {
	let output = '';
	const code = await runInstallerCli({
		argv: ['--help'],
		print: (t) => (output += t),
	});

	assert.strictEqual(code, 0);
	assert.ok(output.includes('Usage: apple-doc-plugin install'));
	assert.ok(output.includes('--target'));
	assert.ok(output.includes('--dry-run'));
});

test('runInstallerCli: missing --target prints error and exits 2', async () => {
	let errOutput = '';
	const code = await runInstallerCli({
		argv: [],
		print: () => {},
		eprint: (t) => (errOutput += t),
	});

	assert.strictEqual(code, 2);
	assert.ok(errOutput.includes('Missing required option "--target <target>"'));
});

test('runInstallerCli: --json prints parseable JSON and exits 0', async () => {
	const tempDir = fs.mkdtempSync(
		path.join(os.tmpdir(), 'apple-docs-cli-inst-'),
	);
	const targetConfig = path.join(tempDir, 'config.json');

	let output = '';
	const code = await runInstallerCli({
		argv: ['--target', 'cursor', '--config-path', targetConfig, '--json'],
		print: (t) => (output += t),
	});

	assert.strictEqual(code, 0);
	const parsed = JSON.parse(output);
	assert.strictEqual(parsed.ok, true);
	assert.strictEqual(parsed.target, 'cursor');
	assert.strictEqual(parsed.serverName, 'apple-docs');
});

test('runInstallerCli: --env flags configure server environment variables', async () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-cli-env-'));
	const targetConfig = path.join(tempDir, 'config.json');

	const code = await runInstallerCli({
		argv: [
			'--target',
			'cursor',
			'--config-path',
			targetConfig,
			'--env',
			'GEMINI_API_KEY=test_api_key_123',
			'--env',
			'APPLE_DOCS_DB_PATH=/custom/db.db',
		],
		print: () => {},
	});

	assert.strictEqual(code, 0);
	const saved = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.ok(saved.mcpServers['apple-docs'].env);
	assert.strictEqual(
		saved.mcpServers['apple-docs'].env.GEMINI_API_KEY,
		'test_api_key_123',
	);
	assert.strictEqual(
		saved.mcpServers['apple-docs'].env.APPLE_DOCS_DB_PATH,
		'/custom/db.db',
	);
});

test('runInstallerCli: --local flag forces local launcher mode', async () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'mcp.json');

	const code = await runInstallerCli({
		argv: ['--target', 'cursor', '--config-path', targetConfig, '--local'],
		print: () => {},
	});

	assert.strictEqual(code, 0);
	const saved = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.strictEqual(saved.mcpServers['apple-docs'].command, 'node');
	assert.ok(saved.mcpServers['apple-docs'].args[0].includes('launcher.cjs'));
});

test('runInstallerCli: default mode writes npx portable configuration', async () => {
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-docs-install-'));
	const targetConfig = path.join(tempDir, 'mcp.json');

	const code = await runInstallerCli({
		argv: ['--target', 'cursor', '--config-path', targetConfig],
		print: () => {},
	});

	assert.strictEqual(code, 0);
	const saved = JSON.parse(fs.readFileSync(targetConfig, 'utf8'));
	assert.strictEqual(saved.mcpServers['apple-docs'].command, 'npx');
	assert.deepStrictEqual(saved.mcpServers['apple-docs'].args, [
		'-y',
		'apple-doc-plugin',
	]);
});
