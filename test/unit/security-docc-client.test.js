import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { FileCache } from '../../dist/apple-client/cache/file-cache.js';
import {
	HttpClient,
	validateDocCRequestPath,
} from '../../dist/apple-client/http-client.js';
import {
	formatContentNodes,
	formatDeclaration,
	formatInlineContent,
	stripInvisibleChars,
} from '../../dist/apple-client/docc-formatter.js';
import { CacheError, ValidationError } from '../../dist/server/errors.js';
import { buildGetDocumentationHandler } from '../../dist/server/handlers/get-documentation.js';
import { registerPrompts } from '../../dist/server/prompts.js';
import { registerResources } from '../../dist/server/resources.js';
import { ServerState } from '../../dist/server/state.js';
import { registerTools } from '../../dist/server/tools.js';

test('FileCache: rejects traversal, backslash, control chars, and technologies.json collision', async () => {
	const baseDir = await fs.mkdtemp(join(tmpdir(), 'apple-docs-filecache-sec-'));
	const cache = new FileCache(baseDir);

	try {
		const hostileSymbols = [
			'../etc/passwd',
			'documentation/../secret',
			'documentation\\swiftui\\view',
			'..\\secret',
			'documentation/swiftui/view?token=1',
			'documentation/swiftui/view#frag',
			'documentation/swiftui/%2e%2e/secret',
			'documentation/swiftui/user@host',
			'documentation/swiftui/view\0.json',
			'documentation/.hidden/view',
			'documentation/swiftui/view.',
			'/documentation/swiftui/view',
			'technologies',
			'Technologies',
			'TECHNOLOGIES',
		];

		for (const badPath of hostileSymbols) {
			await assert.rejects(
				() => cache.loadSymbol(badPath),
				(err) => err instanceof CacheError,
				`loadSymbol should reject hostile path: ${JSON.stringify(badPath)}`,
			);
			await assert.rejects(
				() => cache.saveSymbol(badPath, {}),
				(err) => err instanceof CacheError,
				`saveSymbol should reject hostile path: ${JSON.stringify(badPath)}`,
			);
		}

		const hostileFrameworks = [
			'../escape',
			'SwiftUI\\View',
			'SwiftUI/View',
			'technologies',
			'Technologies',
			'.hidden',
			'SwiftUI.',
			'SwiftUI?x=1',
			'SwiftUI\0',
		];

		for (const badFw of hostileFrameworks) {
			await assert.rejects(
				() => cache.loadFramework(badFw),
				(err) => err instanceof CacheError,
				`loadFramework should reject hostile framework: ${JSON.stringify(badFw)}`,
			);
			await assert.rejects(
				() => cache.saveFramework(badFw, {}),
				(err) => err instanceof CacheError,
				`saveFramework should reject hostile framework: ${JSON.stringify(badFw)}`,
			);
		}

		// Valid symbol and technologies cache still round-trip cleanly inside .cache/
		await cache.saveSymbol('documentation/swiftui/view', {
			metadata: { title: 'View' },
		});
		const loaded = await cache.loadSymbol('documentation/swiftui/view');
		assert.equal(loaded?.metadata?.title, 'View');

		await cache.saveTechnologies({
			swiftui: {
				identifier: 'doc://com.apple.documentation/documentation/SwiftUI',
				title: 'SwiftUI',
				kind: 'symbol',
				role: 'collection',
				url: '/documentation/swiftui',
				abstract: [],
			},
		});
		const loadedTech = await cache.loadTechnologies();
		assert.equal(loadedTech?.swiftui?.title, 'SwiftUI');
	} finally {
		await fs.rm(baseDir, { recursive: true, force: true });
	}
});

test('HttpClient: rejects traversal, query/fragment injection, foreign paths, and control chars', async () => {
	const client = new HttpClient();

	const hostilePaths = [
		'../etc/passwd',
		'documentation/../secret.json',
		'documentation/swiftui\\view.json',
		'documentation/swiftui/view.json?key=leak',
		'documentation/swiftui/view.json#fragment',
		'documentation/swiftui/%2e%2e/secret.json',
		'documentation/swiftui/user@evil.com',
		'//evil.com/pwn.json',
		'https://evil.com/doc.json',
		'other/secret.json',
		'.env',
		'documentation/swiftui/view\0.json',
		'documentation/swiftui/view\nHost: evil.com',
		'documentation/.hidden/view.json',
		'documentation/swiftui/view.',
	];

	for (const badPath of hostilePaths) {
		assert.throws(
			() => validateDocCRequestPath(badPath, false),
			(err) => err instanceof ValidationError,
			`validateDocCRequestPath should reject: ${JSON.stringify(badPath)}`,
		);
		await assert.rejects(
			() => client.makeRequest(badPath),
			(err) => err instanceof ValidationError,
			`makeRequest should reject: ${JSON.stringify(badPath)}`,
		);
	}

	// getDocumentation strictly requires documentation/ or tutorials/ prefix
	await assert.rejects(
		() => client.getDocumentation('not-a-docc-prefix'),
		(err) => err instanceof ValidationError,
	);

	// Legitimate Apple DocC paths resolve strictly under https://developer.apple.com/tutorials/data/
	const techUrl = validateDocCRequestPath(
		'documentation/technologies.json',
		true,
	);
	assert.equal(
		techUrl,
		'https://developer.apple.com/tutorials/data/documentation/technologies.json',
	);
	const tutUrl = validateDocCRequestPath(
		'tutorials/SwiftUI/CreatingViews.json',
		true,
	);
	assert.equal(
		tutUrl,
		'https://developer.apple.com/tutorials/data/tutorials/SwiftUI/CreatingViews.json',
	);
});

test('docc-formatter: neutralizes unsafe links, prevents fence breakout, and strips Cc/Cf chars', () => {
	// Unsafe link schemes render as plain text titles without executable URLs
	const jsLink = formatInlineContent([
		{ type: 'link', title: 'Click me', destination: 'javascript:alert(1)' },
	]);
	assert.equal(jsLink, 'Click me');
	assert.equal(jsLink.includes('javascript:'), false);

	const dataLink = formatInlineContent([
		{
			type: 'link',
			destination: 'data:text/html,<script>alert(1)</script>',
		},
	]);
	assert.equal(dataLink, 'Link');
	assert.equal(dataLink.includes('data:'), false);

	// Safe https://, doc://, and /documentation/ links remain clickable
	const safeLinks = formatInlineContent([
		{
			type: 'link',
			title: 'SwiftUI',
			destination: 'https://developer.apple.com/documentation/swiftui',
		},
		{ type: 'text', text: ' ' },
		{
			type: 'link',
			title: 'Doc',
			destination: 'doc://com.apple.SwiftUI/documentation/SwiftUI/View',
		},
		{ type: 'text', text: ' ' },
		{
			type: 'link',
			title: 'Rel',
			destination: '/documentation/swiftui/view',
		},
	]);
	assert.equal(
		safeLinks,
		'[SwiftUI](https://developer.apple.com/documentation/swiftui) [Doc](doc://com.apple.SwiftUI/documentation/SwiftUI/View) [Rel](/documentation/swiftui/view)',
	);

	// Triple-backtick breakout in codeListing and formatDeclaration uses wider dynamic fences
	const listing = formatContentNodes([
		{
			type: 'codeListing',
			syntax: 'swift',
			code: ['let a = 1', '```', 'injected markdown', '```'],
		},
	]);
	assert.ok(listing.startsWith('````swift\n'));
	assert.ok(listing.endsWith('\n````'));

	const decl = formatDeclaration([
		{
			kind: 'declarations',
			declarations: [
				{
					languages: ['swift'],
					tokens: [{ kind: 'text', text: 'let s = "```"' }],
				},
			],
		},
	]);
	assert.equal(decl, '````swift\nlet s = "```"\n````');

	// Inline codeVoice with backticks uses wider delimiters
	const inlineCode = formatInlineContent([
		{ type: 'codeVoice', code: '`nested`' },
	]);
	assert.equal(inlineCode, '`` `nested` ``');

	// Invisible C0/C1/Cf chars stripped while preserving \n and \t
	assert.equal(
		stripInvisibleChars('hi\u0000\u200B\u202E\u0085\n\tok'),
		'hi\n\tok',
	);
});

test('tools.ts and get-documentation.ts scrub secrets from error responses', async () => {
	const leakedKey = 'AIzaSyD1234567890abcdef1234567890';
	const leakedBearer = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig';

	// 1. CallTool error redaction
	const server = new Server(
		{ name: 'apple-docs-sec-test', version: '1.0.0' },
		{ capabilities: { tools: {} } },
	);
	registerTools(server, {
		client: {},
		state: new ServerState(),
		searchEngine: {
			search: async () => {
				throw new Error(
					`Upstream auth failed with ${leakedKey} and ${leakedBearer}`,
				);
			},
		},
	});
	const [ct, st] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(st);
	await client.connect(ct);
	try {
		const res = await client.callTool({
			name: 'search_symbols',
			arguments: { query: 'View' },
		});
		assert.equal(res.isError, true);
		assert.equal(res.content[0].text.includes(leakedKey), false);
		assert.equal(res.content[0].text.includes('eyJhbGciOiJIUzI1NiJ9'), false);
		assert.ok(res.content[0].text.includes('[REDACTED]'));
	} finally {
		await client.close();
		await server.close();
	}

	// 2. get_documentation error redaction
	const getDoc = buildGetDocumentationHandler({
		client: {
			getFramework: async () => ({}),
			getSymbol: async () => {
				throw new Error(`Fetch failed for ?key=${leakedKey}`);
			},
			extractText: () => '',
			formatPlatforms: () => 'iOS',
		},
		state: new ServerState(),
	});
	const docRes = await getDoc({
		path: 'documentation/SwiftUI/MissingSymbol',
		framework: 'SwiftUI',
	});
	assert.equal(docRes.isError, true);
	assert.equal(docRes.content[0].text.includes(leakedKey), false);
	assert.ok(docRes.content[0].text.includes('[REDACTED]'));
});

test('prompts.ts and resources.ts enforce fence breakout, -32602 error codes, and dimension-mismatch truthfulness', async () => {
	const server = new Server(
		{ name: 'apple-docs-sec-mcp-test', version: '1.0.0' },
		{ capabilities: { prompts: {}, resources: {} } },
	);
	registerPrompts(server);
	registerResources(server, {
		client: {},
		state: new ServerState(),
		db: {
			assertNotReplaced: () => {},
			probeReadability: () => ({ readable: true }),
			getEmbeddingStatus: () => ({
				semanticItemCount: 2500,
				threshold: 100,
				hybridEnabled: true,
				mode: 'hybrid',
				storageHasVectors: true,
			}),
			getStoredVectorWidth: () => 768,
			getStoredEmbeddingModel: () => 'embeddinggemma-300m',
			getFrameworks: () => ['SwiftUI'],
			getSymbolCount: () => 2500,
			getMeta: () => undefined,
		},
		searchEngine: {
			embeddingProvider: {
				id: 'gemini',
				modelId: 'embeddinggemma-300m',
				dimensions: 1536,
			},
		},
	});

	const [ct, st] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(st);
	await client.connect(ct);
	try {
		// Prompt fence breakout
		const prompt = await client.getPrompt({
			name: 'audit-deprecation',
			arguments: { code: '```\nmalicious\n```' },
		});
		assert.ok(prompt.messages[0].content.text.includes('````swift\n'));

		// Unknown prompt -> -32602
		await assert.rejects(
			() => client.getPrompt({ name: 'does-not-exist', arguments: {} }),
			(err) => err.code === -32602,
		);

		// Malformed percent-encoding -> -32602 (never -32603 URIError)
		await assert.rejects(
			() => client.readResource({ uri: 'apple-docs://symbols/%E0%A4%A' }),
			(err) => err.code === -32602,
		);

		// Status truthfulness under dimension mismatch
		const statusRes = await client.readResource({ uri: 'apple-docs://status' });
		const status = JSON.parse(statusRes.contents[0].text);
		assert.equal(status.hybridEnabled, false);
		assert.notEqual(status.searchMode, 'hybrid');
		assert.ok(status.searchMode.includes('dimension mismatch'));
	} finally {
		await client.close();
		await server.close();
	}
});
