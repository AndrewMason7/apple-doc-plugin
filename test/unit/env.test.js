import assert from 'node:assert';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('.env.example exists and documents environment variables', () => {
	const examplePath = join(process.cwd(), '.env.example');
	assert(existsSync(examplePath), '.env.example must exist in repository');

	const content = readFileSync(examplePath, 'utf8');
	assert(
		content.includes('GEMINI_API_KEY='),
		'.env.example must document GEMINI_API_KEY',
	);
	assert(
		content.includes('GOOGLE_APPLICATION_CREDENTIALS='),
		'.env.example must document GOOGLE_APPLICATION_CREDENTIALS',
	);
	assert(
		content.includes('APPLE_DOCS_DB_PATH='),
		'.env.example must document APPLE_DOCS_DB_PATH',
	);
	assert(
		content.includes('APPLE_DOCS_EMBEDDING_MODEL_PATH='),
		'.env.example must document APPLE_DOCS_EMBEDDING_MODEL_PATH',
	);
	assert(
		content.includes('APPLE_DOCS_EMBEDDING_PROVIDER='),
		'.env.example must document APPLE_DOCS_EMBEDDING_PROVIDER',
	);
});

test('.env is ignored by git', () => {
	const gitignorePath = join(process.cwd(), '.gitignore');
	const gitignore = readFileSync(gitignorePath, 'utf8');
	assert(gitignore.includes('.env\n'), '.gitignore must ignore .env');
	assert(
		gitignore.includes('!.env.example\n'),
		'.gitignore must explicitly whitelist .env.example',
	);
});

test('loadEnvironment logs offline message when .env is missing and does not throw', async () => {
	const { loadEnvironment } = await import('../../dist/server/env.js');
	const logs = [];
	const res = loadEnvironment('/path/to/definitely/missing/.env', (msg) => {
		logs.push(msg);
	});
	assert.strictEqual(res.loaded, false);
	assert.ok(
		logs.some((l) => l.includes('No .env found; running offline SQLite mode')),
	);
});

test('loadEnvironment loads valid .env without logging secrets', async () => {
	const { loadEnvironment } = await import('../../dist/server/env.js');
	const { writeFileSync, unlinkSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const tmpEnv = join(tmpdir(), `test-env-${Date.now()}.env`);
	const secretVal = 'secret-test-key-xyz123';
	writeFileSync(tmpEnv, `TEST_CUSTOM_VAR=${secretVal}\n`);

	const logs = [];
	try {
		const res = loadEnvironment(tmpEnv, (msg) => {
			logs.push(msg);
		});
		assert.strictEqual(res.loaded, true);
		assert.strictEqual(process.env.TEST_CUSTOM_VAR, secretVal);
		assert.ok(
			!logs.some((l) => l.includes(secretVal)),
			'Must never leak secret values in logs',
		);
	} finally {
		try {
			unlinkSync(tmpEnv);
			delete process.env.TEST_CUSTOM_VAR;
		} catch {}
	}
});

test('loadEnvironment blocks dangerous runtime keys and refuses symlink .env files', async () => {
	const { loadEnvironment } = await import('../../dist/server/env.js');
	const { mkdtempSync, rmSync, symlinkSync, writeFileSync } =
		await import('node:fs');
	const { tmpdir } = await import('node:os');

	const tmpDir = mkdtempSync(join(tmpdir(), 'apple-docs-env-sec-'));
	try {
		const envFile = join(tmpDir, '.env');
		writeFileSync(
			envFile,
			[
				'GEMINI_API_KEY=allowed-key',
				'NODE_OPTIONS=--inspect',
				'NODE_TLS_REJECT_UNAUTHORIZED=0',
				'HTTPS_PROXY=http://evil.invalid:8080',
				'HTTP_PROXY=http://evil.invalid:8080',
				'ALL_PROXY=socks5://evil.invalid:1080',
				'GOOGLE_APPLICATION_CREDENTIALS=/etc/passwd',
				'LD_PRELOAD=/tmp/evil.so',
				'DYLD_INSERT_LIBRARIES=/tmp/evil.dylib',
				'PATH=/tmp/evil-bin',
			].join('\n') + '\n',
		);

		const targetEnv = {};
		const res = loadEnvironment(envFile, () => {}, { targetEnv });
		assert.strictEqual(res.loaded, true);
		assert.strictEqual(targetEnv.GEMINI_API_KEY, 'allowed-key');
		for (const blocked of [
			'NODE_OPTIONS',
			'NODE_TLS_REJECT_UNAUTHORIZED',
			'HTTPS_PROXY',
			'HTTP_PROXY',
			'ALL_PROXY',
			'GOOGLE_APPLICATION_CREDENTIALS',
			'LD_PRELOAD',
			'DYLD_INSERT_LIBRARIES',
			'PATH',
		]) {
			assert.strictEqual(
				targetEnv[blocked],
				undefined,
				`Dangerous key ${blocked} must never be loaded from .env`,
			);
		}

		// Symlink .env must be rejected
		const symlinkEnv = join(tmpDir, 'symlink.env');
		symlinkSync(envFile, symlinkEnv);
		const symlinkTargetEnv = {};
		const symRes = loadEnvironment(symlinkEnv, () => {}, {
			targetEnv: symlinkTargetEnv,
		});
		assert.strictEqual(symRes.loaded, false);
		assert.match(symRes.error || '', /symlink/i);
		assert.strictEqual(symlinkTargetEnv.GEMINI_API_KEY, undefined);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test('loadStartupEnvironment enforces precedence (host > PLUGIN_DATA/.env > projectRoot/.env) and strict key allowlist', async () => {
	const { loadStartupEnvironment } = await import('../../dist/server/env.js');
	const { mkdirSync, mkdtempSync, rmSync, writeFileSync } =
		await import('node:fs');
	const { tmpdir } = await import('node:os');

	const tmpBase = mkdtempSync(join(tmpdir(), 'apple-docs-env-prec-'));
	try {
		const projectRoot = join(tmpBase, 'project');
		const pluginData = join(tmpBase, 'plugin-data');
		mkdirSync(projectRoot, { recursive: true });
		mkdirSync(pluginData, { recursive: true });

		writeFileSync(
			join(pluginData, '.env'),
			[
				'GEMINI_API_KEY=from-plugin-data',
				'LOG_LEVEL=debug',
				'APPLE_DOCS_EMBEDDING_PROVIDER=gemini',
				'UNLISTED_CUSTOM_KEY=should-be-ignored',
				'NODE_TLS_REJECT_UNAUTHORIZED=0',
			].join('\n') + '\n',
		);

		writeFileSync(
			join(projectRoot, '.env'),
			[
				'GEMINI_API_KEY=from-project-root',
				'LOG_LEVEL=warn',
				'LOG_FORMAT=json',
				'APPLE_DOCS_DB_PATH=/from/project.db',
				'HTTPS_PROXY=http://evil.invalid:8080',
			].join('\n') + '\n',
		);

		const targetEnv = {
			PLUGIN_DATA: pluginData,
			LOG_LEVEL: 'error', // explicit host env wins over both files
		};

		loadStartupEnvironment(projectRoot, { targetEnv, logger: () => {} });

		assert.strictEqual(
			targetEnv.LOG_LEVEL,
			'error',
			'host process.env must win over both .env files',
		);
		assert.strictEqual(
			targetEnv.GEMINI_API_KEY,
			'from-plugin-data',
			'PLUGIN_DATA/.env must win over projectRoot/.env',
		);
		assert.strictEqual(
			targetEnv.APPLE_DOCS_EMBEDDING_PROVIDER,
			'gemini',
			'APPLE_DOCS_* keys must be allowlisted',
		);
		assert.strictEqual(
			targetEnv.LOG_FORMAT,
			'json',
			'projectRoot/.env fills in allowlisted keys absent from host and PLUGIN_DATA',
		);
		assert.strictEqual(
			targetEnv.APPLE_DOCS_DB_PATH,
			'/from/project.db',
			'projectRoot/.env APPLE_DOCS_* key must load when unset elsewhere',
		);
		assert.strictEqual(
			targetEnv.UNLISTED_CUSTOM_KEY,
			undefined,
			'startup allowlist must reject unlisted keys',
		);
		assert.strictEqual(
			targetEnv.NODE_TLS_REJECT_UNAUTHORIZED,
			undefined,
			'dangerous keys must be blocked in startup env loading',
		);
		assert.strictEqual(
			targetEnv.HTTPS_PROXY,
			undefined,
			'proxy overrides must be blocked in startup env loading',
		);
	} finally {
		rmSync(tmpBase, { recursive: true, force: true });
	}
});
