import assert from 'node:assert';
import test from 'node:test';
import { CORE_FRAMEWORKS } from '../../dist/server/db/frameworks.js';
import { buildDiscoverHandler } from '../../dist/server/handlers/discover.js';
import { ServerState } from '../../dist/server/state.js';

test('CORE_FRAMEWORKS is the single source of truth for indexed frameworks', () => {
	assert.ok(Array.isArray(CORE_FRAMEWORKS));
	assert.strictEqual(CORE_FRAMEWORKS.length, 35);
	const expected = [
		'SwiftUI',
		'UIKit',
		'Foundation',
		'SwiftData',
		'Combine',
		'AppKit',
		'Observation',
		'CoreLocation',
		'StoreKit',
		'WidgetKit',
		'AuthenticationServices',
		'LocalAuthentication',
		'Security',
		'AVFoundation',
		'AVKit',
		'UserNotifications',
		'MapKit',
		'RealityKit',
		'Vision',
		'CoreData',
		'WebKit',
		'FoundationModels',
		'AppIntents',
		'ActivityKit',
		'TipKit',
		'Charts',
		'CryptoKit',
		'Network',
		'CloudKit',
		'CoreML',
		'Metal',
		'Testing',
		'PhotosUI',
		'Translation',
		'ImagePlayground',
	];
	assert.deepStrictEqual([...CORE_FRAMEWORKS], expected);
});

test('discover_technologies lists the indexed frameworks even when offline', async () => {
	const offlineClient = {
		getTechnologies: async () => {
			throw new Error('network down');
		},
		extractText: (abstract) => abstract?.map((a) => a.text).join('') || '',
	};
	const state = new ServerState();
	const handler = buildDiscoverHandler({ client: offlineClient, state });

	const res = await handler({ pageSize: 50 });
	const text = res.content[0].text;
	assert.ok(text.includes('Total indexed frameworks'));
	assert.ok(text.includes('35'));
	assert.ok(text.includes('### SwiftUI'));
	assert.ok(text.includes('### UIKit'));
	assert.ok(text.includes('### Foundation'));
	assert.ok(text.includes('### FoundationModels'));
	assert.ok(text.includes('### AppIntents'));
	assert.ok(text.includes('### Metal'));
	assert.ok(text.includes('### StoreKit'));
	assert.ok(text.includes('### WebKit'));
	assert.ok(text.includes('Pass `framework: "<FrameworkName>"` directly'));
});
