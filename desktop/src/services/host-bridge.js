/**
 * Apple Developer Documentation Studio — Host Bridge Services
 */

import { haptic, host } from '@hermes/plugin-sdk';
import { PLUGIN_ID } from '../data/constants.js';

export function safeHaptic(type = 'tap') {
	try {
		if (typeof haptic === 'function') haptic(type);
	} catch {}
}

export function safeNavigate(path) {
	try {
		if (typeof host?.navigate === 'function') {
			host.navigate(path);
		}
	} catch {}
}

const OVERLAY_ROUTE_PREFIXES = [
	'/settings',
	'/command-center',
	'/agents',
	'/starmap',
	'/cron',
	'/profiles',
	'/webhooks',
];

export function isOverlayHashRoute(rawHash) {
	if (typeof rawHash !== 'string' || !rawHash.trim()) return false;
	const stripped = rawHash.trim().replace(/^#/, '');
	const pathname = stripped.split('?')[0].split('#')[0];
	return OVERLAY_ROUTE_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
	);
}

const paneControllers = new Map();

export function registerPaneController(paneId, controller) {
	if (!paneId || !controller || typeof controller !== 'object') return () => {};
	const bareId = paneId.includes(':')
		? paneId.split(':').slice(1).join(':')
		: paneId;
	paneControllers.set(bareId, controller);
	return () => {
		if (paneControllers.get(bareId) === controller) {
			paneControllers.delete(bareId);
		}
	};
}

export function safeClosePane(paneId = 'inspector-pane') {
	try {
		const bareId = paneId.includes(':')
			? paneId.split(':').slice(1).join(':')
			: paneId;
		const controller = paneControllers.get(bareId);
		if (controller && typeof controller.close === 'function') {
			controller.close();
			return true;
		}
	} catch {}
	return false;
}

export function safeOpenPane(paneId = 'inspector-pane', options = {}) {
	try {
		const bareId = paneId.includes(':')
			? paneId.split(':').slice(1).join(':')
			: paneId;
		const scopedId = paneId.includes(':') ? paneId : `${PLUGIN_ID}:${paneId}`;
		const controller = paneControllers.get(bareId);
		if (controller && typeof controller.open === 'function') {
			controller.open();
		}
		const currentHash =
			typeof window !== 'undefined' && window?.location?.hash
				? window.location.hash
				: '';
		const shouldLeaveOverlay =
			Boolean(options?.leaveOverlay) || isOverlayHashRoute(currentHash);

		if (shouldLeaveOverlay && typeof host?.navigate === 'function') {
			host.navigate('/');
		}

		const reveal = () => {
			try {
				if (typeof host?.undismissPane === 'function') {
					host.undismissPane(scopedId);
				}
				if (typeof host?.revealPane === 'function') {
					host.revealPane(scopedId);
				}
			} catch {}
		};

		if (typeof host?.undismissPane === 'function') {
			host.undismissPane(scopedId);
		}
		if (typeof host?.revealPane === 'function') {
			host.revealPane(scopedId);
			if (shouldLeaveOverlay && typeof Promise === 'function') {
				Promise.resolve().then(reveal);
			}
			return true;
		}
	} catch {}
	return false;
}

let activeSidePaneTab = 'docs';
let pendingDockSearchIntent = null;
const sidePaneTabListeners = new Set();
const dockSearchIntentListeners = new Set();

export function getSidePaneTab() {
	return activeSidePaneTab;
}

export function setSidePaneTab(tab) {
	const normalized = tab === 'errors' ? 'errors' : 'docs';
	activeSidePaneTab = normalized;
	for (const listener of sidePaneTabListeners) {
		try {
			listener(normalized);
		} catch {}
	}
}

export function subscribeSidePaneTab(listener) {
	if (typeof listener !== 'function') return () => {};
	sidePaneTabListeners.add(listener);
	return () => {
		sidePaneTabListeners.delete(listener);
	};
}

export function requestDockFrameworkSearch(framework, query = '') {
	setSidePaneTab('docs');
	const intent = {
		framework: typeof framework === 'string' ? framework.trim() : '',
		query: typeof query === 'string' ? query.trim() : '',
	};
	if (dockSearchIntentListeners.size === 0) {
		pendingDockSearchIntent = intent;
		return;
	}
	pendingDockSearchIntent = null;
	for (const listener of dockSearchIntentListeners) {
		try {
			listener(intent);
		} catch {}
	}
}

export function subscribeDockSearchIntent(listener) {
	if (typeof listener !== 'function') return () => {};
	dockSearchIntentListeners.add(listener);
	if (pendingDockSearchIntent !== null) {
		const buffered = pendingDockSearchIntent;
		pendingDockSearchIntent = null;
		try {
			listener(buffered);
		} catch {}
	}
	return () => {
		dockSearchIntentListeners.delete(listener);
	};
}

export function clearSidePaneTabListeners() {
	sidePaneTabListeners.clear();
	dockSearchIntentListeners.clear();
	paneControllers.clear();
	pendingDockSearchIntent = null;
	activeSidePaneTab = 'docs';
}

export function safeNotify(message, kind = 'info') {
	try {
		if (typeof host?.notify === 'function') {
			host.notify({ kind, message });
		}
	} catch {}
}

export async function safeWriteClipboard(ctx, text) {
	try {
		if (ctx?.os?.writeClipboard) {
			return Boolean(await ctx.os.writeClipboard(text));
		}
	} catch {}
	return false;
}

const ALLOWED_EXTERNAL_HOSTS = new Set([
	'developer.apple.com',
	'aistudio.google.com',
]);

const SAFE_APPLE_DOC_PATH_RE =
	/^\/(?:documentation|tutorials)\/[a-zA-Z0-9/_().:-]+$/;

const CONTROL_OR_FORMAT_CHAR_RE = /[\p{Cc}\p{Cf}]/u;

export function isSafeAppleDocPath(rawPath) {
	if (typeof rawPath !== 'string') return false;
	if (CONTROL_OR_FORMAT_CHAR_RE.test(rawPath)) return false;
	const trimmed = rawPath.trim();
	if (trimmed.length > 512) return false;
	if (!SAFE_APPLE_DOC_PATH_RE.test(trimmed)) {
		return false;
	}
	if (
		trimmed.includes('..') ||
		trimmed.includes('%') ||
		trimmed.includes('?') ||
		trimmed.includes('#') ||
		trimmed.includes('\\') ||
		/\s/.test(trimmed)
	) {
		return false;
	}
	return true;
}

export function extractBareSymbolName(rawTitle) {
	return String(rawTitle || '')
		.split('/')[0]
		.split('(')[0]
		.replace(/^(?:static\s+)?func\s+|^var\s+|^@/, '')
		.trim();
}

export function formatAppleRef(framework, rawTitle) {
	const fw = String(framework || 'SwiftUI').trim() || 'SwiftUI';
	const bare = extractBareSymbolName(rawTitle);
	return bare ? `@apple:${fw}/${bare}` : `@apple:${fw}`;
}

export function safeOpenExternal(ctx, url) {
	try {
		if (!ctx?.os?.openExternal || typeof url !== 'string') {
			return false;
		}
		const parsed = new URL(url.trim());
		if (parsed.protocol !== 'https:') {
			return false;
		}
		if (parsed.username || parsed.password || parsed.port) {
			return false;
		}
		const hostName = parsed.hostname.toLowerCase();
		if (!ALLOWED_EXTERNAL_HOSTS.has(hostName)) {
			return false;
		}
		if (hostName === 'developer.apple.com') {
			const pathname = parsed.pathname || '/';
			if (pathname !== '/' && !isSafeAppleDocPath(pathname)) {
				return false;
			}
		}
		return Boolean(ctx.os.openExternal(parsed.toString()));
	} catch {}
	return false;
}

export async function insertIntoChatComposer(
	ctx,
	text,
	navigateToChat = false,
	sessionId = null,
) {
	safeHaptic('tap');
	try {
		if (navigateToChat) {
			safeNavigate('/');
		}
		if (typeof host?.composer?.insertText === 'function') {
			const inserted = await host.composer.insertText(sessionId ?? null, text, {
				mode: 'inline',
			});
			if (inserted) {
				safeNotify(`Inserted ${text} into chat composer`, 'success');
				return;
			}
		}
	} catch {
		// Fall back to clipboard when no active chat composer is mounted
	}
	const copied = await safeWriteClipboard(ctx, text);
	safeNotify(
		copied
			? `Copied ${text} to clipboard (open a chat to paste)`
			: 'Could not insert into composer',
		copied ? 'info' : 'error',
	);
}

export async function sendDemoCommandInChat(ctx, sessionId = null) {
	safeHaptic('tap');
	const cmd = '/apple-docs demo';
	try {
		safeNavigate('/');
		if (typeof host?.composer?.setDraft === 'function') {
			const ok = await host.composer.setDraft(sessionId ?? null, cmd);
			if (ok) {
				safeNotify(
					'Loaded `/apple-docs demo` in composer — press Enter to run!',
					'success',
				);
				return;
			}
		}
	} catch {
		// Fallback to clipboard
	}
	const copied = await safeWriteClipboard(ctx, cmd);
	safeNotify(
		copied
			? 'Copied `/apple-docs demo` to clipboard — paste in any chat!'
			: 'Could not copy `/apple-docs demo`',
		copied ? 'info' : 'error',
	);
}
