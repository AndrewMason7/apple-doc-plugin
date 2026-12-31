import assert from 'node:assert';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { AppleDocsDB } from '../../dist/server/db/database.js';
import { setAutoImportInFlightForTest } from '../../dist/server/services/download-vectors.js';
import { ServerState } from '../../dist/server/state.js';
import { registerResources } from '../../dist/server/resources.js';

test('MCP Resources: lists static resources and templates', async () => {
	const db = new AppleDocsDB(':memory:');
	db.insertSymbol({
		id: 'documentation/swiftui/view',
		framework: 'SwiftUI',
		title: 'View',
		kind: 'protocol',
		abstract: 'A type that represents part of the user interface of an app.',
		path: '/documentation/swiftui/view',
		platforms: ['iOS', 'macOS'],
		isPrimaryType: true,
	});

	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
		db,
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		const resourcesList = await client.listResources();
		assert.ok(Array.isArray(resourcesList.resources));
		assert.strictEqual(resourcesList.resources.length, 2);
		assert.ok(
			resourcesList.resources.some((r) => r.uri === 'apple-docs://status'),
		);
		assert.ok(
			resourcesList.resources.some((r) => r.uri === 'apple-docs://frameworks'),
		);
		assert.strictEqual(
			resourcesList.resources.some((r) =>
				r.uri.startsWith('apple-docs://symbols/'),
			),
			false,
			'Per-framework symbol URIs must be exposed via resourceTemplates, not duplicated in resources/list',
		);

		const templatesList = await client.listResourceTemplates();
		assert.ok(Array.isArray(templatesList.resourceTemplates));
		assert.ok(
			templatesList.resourceTemplates.some(
				(t) => t.uriTemplate === 'apple-docs://symbols/{framework}',
			),
		);
	} finally {
		db.close();
		await client.close();
		await server.close();
	}
});

test('MCP Resources: reads apple-docs://frameworks resource content', async () => {
	const db = new AppleDocsDB(':memory:');
	db.insertSymbol({
		id: 'documentation/swiftui/view',
		framework: 'SwiftUI',
		title: 'View',
		kind: 'protocol',
		abstract: 'A view.',
		path: '/documentation/swiftui/view',
		platforms: ['iOS'],
		isPrimaryType: true,
	});

	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
		db,
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		const readRes = await client.readResource({
			uri: 'apple-docs://frameworks',
		});
		assert.strictEqual(readRes.contents.length, 1);
		assert.strictEqual(readRes.contents[0].mimeType, 'application/json');

		const data = JSON.parse(readRes.contents[0].text);
		assert.strictEqual(data.uri, 'apple-docs://frameworks');
		assert.ok(data.totalFrameworks >= 1);
		const swiftui = data.frameworks.find((f) => f.name === 'SwiftUI');
		assert.ok(swiftui);
		assert.strictEqual(swiftui.symbolCount, 1);
		assert.strictEqual(swiftui.primaryTypeCount, 1);
	} finally {
		db.close();
		await client.close();
		await server.close();
	}
});

test('MCP Resources: reads apple-docs://symbols/{framework} resource content', async () => {
	const db = new AppleDocsDB(':memory:');
	db.insertSymbol({
		id: 'documentation/swiftui/view',
		framework: 'SwiftUI',
		title: 'View',
		kind: 'protocol',
		abstract: 'A view protocol.',
		path: '/documentation/swiftui/view',
		platforms: ['iOS'],
		isPrimaryType: true,
	});
	db.insertSymbol({
		id: 'documentation/swiftui/vstack',
		framework: 'SwiftUI',
		title: 'VStack',
		kind: 'struct',
		abstract: 'A vertical stack.',
		path: '/documentation/swiftui/vstack',
		platforms: ['iOS'],
		isPrimaryType: true,
	});

	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
		db,
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		const readRes = await client.readResource({
			uri: 'apple-docs://symbols/SwiftUI',
		});
		assert.strictEqual(readRes.contents.length, 1);
		const data = JSON.parse(readRes.contents[0].text);
		assert.strictEqual(data.framework, 'SwiftUI');
		assert.strictEqual(data.count, 2);
		assert.ok(data.symbols.some((s) => s.title === 'View'));
		assert.ok(data.symbols.some((s) => s.title === 'VStack'));
	} finally {
		db.close();
		await client.close();
		await server.close();
	}
});

test('MCP Resources: throws on unknown resource URI', async () => {
	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		await assert.rejects(
			async () => {
				await client.readResource({ uri: 'apple-docs://unknown-resource' });
			},
			(err) => {
				assert.strictEqual(err.code, -32002);
				assert.match(err.message, /Unknown resource URI/);
				return true;
			},
		);

		await assert.rejects(
			async () => {
				await client.readResource({
					uri: 'apple-docs://symbols/NotAFrameworkXYZ',
				});
			},
			(err) => {
				assert.strictEqual(err.code, -32002);
				assert.match(err.message, /is not recognized as an Apple framework/);
				return true;
			},
		);

		await assert.rejects(
			async () => {
				await client.readResource({
					uri: 'apple-docs://symbols/%E0%A4%A',
				});
			},
			(err) => {
				assert.strictEqual(err.code, -32602);
				assert.match(err.message, /Malformed percent-encoding/);
				return true;
			},
		);
	} finally {
		await client.close();
		await server.close();
	}
});

test('MCP Resources: reads apple-docs://status resource content', async () => {
	const db = new AppleDocsDB(':memory:');
	db.setMeta('built_at', '2026-12-31T00:00:00.000Z');
	db.setMeta('corpus_sha256', 'deadbeef1234');
	db.insertSymbol({
		id: 'documentation/foundationmodels/generable',
		framework: 'FoundationModels',
		title: 'Generable',
		kind: 'protocol',
		abstract: 'A type that an on-device language model can generate.',
		path: '/documentation/foundationmodels/generable',
		platforms: ['iOS', 'macOS'],
		isPrimaryType: true,
	});

	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
		db,
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		const readRes = await client.readResource({
			uri: 'apple-docs://status',
		});
		assert.strictEqual(readRes.contents.length, 1);
		assert.strictEqual(readRes.contents[0].mimeType, 'application/json');
		const data = JSON.parse(readRes.contents[0].text);
		assert.strictEqual(data.uri, 'apple-docs://status');
		assert.strictEqual(data.symbolCount, 1);
		assert.strictEqual(data.semanticItemCount, 0);
		assert.strictEqual(data.searchMode, 'lexical-only');
		assert.strictEqual(data.builtAt, '2026-12-31T00:00:00.000Z');
		assert.strictEqual(data.corpusSha256, 'deadbeef1234');
	} finally {
		db.close();
		await client.close();
		await server.close();
	}
});

test('MCP Resources: apple-docs://frameworks lists all 35 core frameworks', async () => {
	const server = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(server, {
		client: {},
		state: new ServerState(),
	});

	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '1.0.0' });
	await server.connect(serverTransport);
	await client.connect(clientTransport);

	try {
		const readRes = await client.readResource({
			uri: 'apple-docs://frameworks',
		});
		const data = JSON.parse(readRes.contents[0].text);
		assert.strictEqual(data.totalFrameworks, 35);
		const names = data.frameworks.map((f) => f.name);
		assert.ok(names.includes('SwiftUI'));
		assert.ok(names.includes('FoundationModels'));
		assert.ok(names.includes('AppIntents'));
		assert.ok(names.includes('Metal'));
		assert.ok(names.includes('StoreKit'));
		assert.ok(names.includes('AuthenticationServices'));
		assert.ok(names.includes('Security'));
		assert.ok(names.includes('WebKit'));
	} finally {
		await client.close();
		await server.close();
	}
});

test('MCP Resources: apple-docs://status reports mismatch, hydration, unreadable, and replaced states truthfully', async () => {
	// 1. Dimension mismatch must never claim hybridEnabled: true or searchMode: "hybrid"
	const mismatchDb = {
		assertNotReplaced: () => {},
		probeReadability: () => ({ readable: true }),
		getEmbeddingStatus: () => ({
			semanticItemCount: 5000,
			threshold: 100,
			hybridEnabled: true,
			mode: 'hybrid',
			storageHasVectors: true,
		}),
		getStoredVectorWidth: () => 768,
		getStoredEmbeddingModel: () => 'embeddinggemma-300m',
		getFrameworks: () => ['SwiftUI'],
		getSymbolCount: () => 5000,
		getMeta: () => undefined,
	};

	const serverMismatch = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(serverMismatch, {
		client: {},
		state: new ServerState(),
		db: mismatchDb,
		searchEngine: {
			embeddingProvider: {
				id: 'gemini',
				modelId: 'embeddinggemma-300m',
				dimensions: 3072,
			},
		},
	});

	const [c1, s1] = InMemoryTransport.createLinkedPair();
	const client1 = new Client({ name: 'test-client', version: '1.0.0' });
	await serverMismatch.connect(s1);
	await client1.connect(c1);
	try {
		const res = await client1.readResource({ uri: 'apple-docs://status' });
		const data = JSON.parse(res.contents[0].text);
		assert.strictEqual(data.hybridEnabled, false);
		assert.notStrictEqual(data.searchMode, 'hybrid');
		assert.ok(data.searchMode.includes('dimension mismatch'));
		assert.deepStrictEqual(data.dimensionMismatch, {
			stored: 768,
			expected: 3072,
		});
	} finally {
		await client1.close();
		await serverMismatch.close();
	}

	// 2. Model mismatch must also disable hybridEnabled
	const serverModelMismatch = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(serverModelMismatch, {
		client: {},
		state: new ServerState(),
		db: mismatchDb,
		searchEngine: {
			embeddingProvider: {
				id: 'gemini',
				modelId: 'gemini-embedding-001',
				dimensions: 768,
			},
		},
	});

	const [c2, s2] = InMemoryTransport.createLinkedPair();
	const client2 = new Client({ name: 'test-client', version: '1.0.0' });
	await serverModelMismatch.connect(s2);
	await client2.connect(c2);
	try {
		const res = await client2.readResource({ uri: 'apple-docs://status' });
		const data = JSON.parse(res.contents[0].text);
		assert.strictEqual(data.hybridEnabled, false);
		assert.notStrictEqual(data.searchMode, 'hybrid');
		assert.ok(data.searchMode.includes('model mismatch'));
	} finally {
		await client2.close();
		await serverModelMismatch.close();
	}

	// 3. Corrupt / unreadable and replaced DBs return honest degraded JSON
	const corruptDb = {
		assertNotReplaced: () => {},
		probeReadability: () => ({
			readable: false,
			error: 'database disk image is malformed',
		}),
	};
	const replacedDb = {
		assertNotReplaced: () => {
			throw new Error('index was replaced — restart the MCP server');
		},
	};
	for (const [stubDb, expectedMode] of [
		[corruptDb, 'unreadable'],
		[replacedDb, 'unavailable'],
	]) {
		const srv = new Server(
			{ name: 'apple-docs-resource-test', version: '1.0.0' },
			{ capabilities: { resources: {} } },
		);
		registerResources(srv, {
			client: {},
			state: new ServerState(),
			db: stubDb,
		});
		const [ct, st] = InMemoryTransport.createLinkedPair();
		const cl = new Client({ name: 'test-client', version: '1.0.0' });
		await srv.connect(st);
		await cl.connect(ct);
		try {
			const res = await cl.readResource({ uri: 'apple-docs://status' });
			const data = JSON.parse(res.contents[0].text);
			assert.strictEqual(data.healthy, false);
			assert.strictEqual(data.hybridEnabled, false);
			assert.strictEqual(data.searchMode, expectedMode);
			assert.ok(data.error);
		} finally {
			await cl.close();
			await srv.close();
		}
	}

	// 4. Hydrating vectors in background reports hydrating and hybridEnabled: false
	const hydratingDb = new AppleDocsDB(':memory:');
	const srvHydrate = new Server(
		{ name: 'apple-docs-resource-test', version: '1.0.0' },
		{ capabilities: { resources: {} } },
	);
	registerResources(srvHydrate, {
		client: {},
		state: new ServerState(),
		db: hydratingDb,
	});
	const [ch, sh] = InMemoryTransport.createLinkedPair();
	const clh = new Client({ name: 'test-client', version: '1.0.0' });
	await srvHydrate.connect(sh);
	await clh.connect(ch);
	setAutoImportInFlightForTest(true);
	try {
		const res = await clh.readResource({ uri: 'apple-docs://status' });
		const data = JSON.parse(res.contents[0].text);
		assert.strictEqual(data.hydrating, true);
		assert.strictEqual(data.hybridEnabled, false);
		assert.strictEqual(data.searchMode, 'hydrating');
	} finally {
		setAutoImportInFlightForTest(false);
		hydratingDb.close();
		await clh.close();
		await srvHydrate.close();
	}
});
