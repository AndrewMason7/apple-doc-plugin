/**
 * Apple Developer Documentation Studio — Semantic Search Configuration Service
 */

import { DEFAULT_SEMANTIC_CONFIG } from '../data/constants.js';

const STORAGE_KEY = 'semanticConfig';
const semanticConfigListeners = new Set();

const CONTROL_OR_FORMAT_RE = /[\p{Cc}\p{Cf}]/gu;

function stripControlChars(value) {
	return String(value ?? '').replace(CONTROL_OR_FORMAT_RE, '');
}

function posixSingleQuote(value) {
	const clean = stripControlChars(value).trim();
	return `'${clean.replace(/'/g, "'\\''")}'`;
}

function sanitizeSemanticConfig(raw) {
	// Strict allowlist against DEFAULT_SEMANTIC_CONFIG: never persists API
	// credentials (Catalog Rule 11) or retired/unknown keys from storage.
	const source = raw && typeof raw === 'object' ? raw : {};
	const sanitized = { ...DEFAULT_SEMANTIC_CONFIG };
	for (const key of Object.keys(DEFAULT_SEMANTIC_CONFIG)) {
		if (
			Object.prototype.hasOwnProperty.call(source, key) &&
			source[key] !== undefined
		) {
			sanitized[key] = source[key];
		}
	}
	sanitized.localModelPath = stripControlChars(sanitized.localModelPath || '');
	return sanitized;
}

function notifySemanticConfigListeners(nextConfig) {
	const snapshot = sanitizeSemanticConfig(nextConfig);
	for (const listener of semanticConfigListeners) {
		try {
			listener(snapshot);
		} catch (err) {
			console.warn('[apple-doc-plugin] semanticConfig listener error:', err);
		}
	}
}

export function subscribeSemanticConfig(listener) {
	if (typeof listener !== 'function') return () => {};
	semanticConfigListeners.add(listener);
	return () => {
		semanticConfigListeners.delete(listener);
	};
}

export function clearSemanticConfigListeners() {
	semanticConfigListeners.clear();
}

export function loadSemanticConfig(ctx) {
	try {
		if (ctx?.storage && typeof ctx.storage.get === 'function') {
			const saved = ctx.storage.get(STORAGE_KEY, null);
			if (saved && typeof saved === 'object') {
				return sanitizeSemanticConfig(saved);
			}
		}
	} catch (err) {
		console.warn(
			'[apple-doc-plugin] Failed to read semanticConfig from storage:',
			err,
		);
	}
	return sanitizeSemanticConfig();
}

export function saveSemanticConfig(ctx, config) {
	const sanitized = sanitizeSemanticConfig(config);
	try {
		if (ctx?.storage && typeof ctx.storage.set === 'function') {
			ctx.storage.set(STORAGE_KEY, sanitized);
			notifySemanticConfigListeners(sanitized);
			return true;
		}
	} catch (err) {
		console.warn(
			'[apple-doc-plugin] Failed to save semanticConfig to storage:',
			err,
		);
	}
	notifySemanticConfigListeners(sanitized);
	return false;
}

export function resetSemanticConfig(ctx) {
	const defaults = sanitizeSemanticConfig();
	try {
		if (ctx?.storage && typeof ctx.storage.remove === 'function') {
			ctx.storage.remove(STORAGE_KEY);
		} else if (ctx?.storage && typeof ctx.storage.set === 'function') {
			ctx.storage.set(STORAGE_KEY, defaults);
		}
	} catch (err) {
		console.warn(
			'[apple-doc-plugin] Failed to reset semanticConfig in storage:',
			err,
		);
	}
	notifySemanticConfigListeners(defaults);
	return defaults;
}

export function generateEnvSnippet(config) {
	const c = sanitizeSemanticConfig(config);
	const safeProvider = stripControlChars(c.provider || 'auto').trim() || 'auto';
	const safeModelPath = stripControlChars(c.localModelPath || '').trim();
	const lines = [
		'# Apple Developer Documentation — Semantic Search Environment Config',
		`APPLE_DOCS_EMBEDDING_PROVIDER=${safeProvider}`,
		'# Set GEMINI_API_KEY in your Hermes profile .env (read via services.secrets)',
		'# GEMINI_API_KEY=your_gemini_api_key_here',
	];

	if (safeModelPath) {
		lines.push(`APPLE_DOCS_EMBEDDING_MODEL_PATH=${safeModelPath}`);
	} else {
		lines.push(
			'# APPLE_DOCS_EMBEDDING_MODEL_PATH=./data/embeddinggemma-2-Q8_0.gguf',
		);
	}

	lines.push(`APPLE_DOCS_EMBEDDING_DIMENSIONS=${c.dimensions || 768}`);

	if (!c.autoImportVectors) {
		lines.push('APPLE_DOCS_SKIP_AUTO_IMPORT=1');
	}

	return lines.join('\n');
}

export function generateMcpConfigSnippet(config) {
	const c = sanitizeSemanticConfig(config);
	const safeModelPath = stripControlChars(c.localModelPath || '').trim();
	const env = {
		APPLE_DOCS_EMBEDDING_PROVIDER:
			stripControlChars(c.provider || 'auto').trim() || 'auto',
		APPLE_DOCS_EMBEDDING_DIMENSIONS: String(c.dimensions || 768),
	};
	if (c.provider === 'gemini' || c.provider === 'auto') {
		env.GEMINI_API_KEY = '${GEMINI_API_KEY}';
	}
	if (safeModelPath) {
		env.APPLE_DOCS_EMBEDDING_MODEL_PATH = safeModelPath;
	}
	if (!c.autoImportVectors) {
		env.APPLE_DOCS_SKIP_AUTO_IMPORT = '1';
	}

	const snippet = {
		mcpServers: {
			'apple-docs': {
				command: 'npx',
				args: ['-y', 'apple-doc-plugin'],
				env,
			},
		},
	};

	return JSON.stringify(snippet, null, 2);
}

export function generateDoccIndexCommand(options = {}) {
	const { path = '', framework = '', dryRun = false } = options;
	let cmd = 'apple-doc-plugin index-xcode';
	const cleanPath = stripControlChars(path).trim();
	const cleanFramework = stripControlChars(framework).trim();
	if (cleanPath) {
		cmd += ` --path ${posixSingleQuote(cleanPath)}`;
	}
	if (cleanFramework) {
		cmd += ` --framework ${posixSingleQuote(cleanFramework)}`;
	}
	if (dryRun) {
		cmd += ' --dry-run';
	}
	return cmd;
}
