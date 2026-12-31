/**
 * Apple Developer Documentation — Dock Preferences & Recent History Service
 *
 * Persists user preferences and recent symbol lookups strictly through
 * Hermes Desktop's `ctx.storage` API (zero secrets, zero localStorage escapes).
 */

import {
	DEFAULT_DOCK_PREFS,
	PLATFORM_FILTER_OPTIONS,
} from '../data/constants.js';

const PREFS_KEY = 'dockPrefs';
const RECENTS_KEY = 'recentSymbols';
const DOCK_OPEN_KEY = 'dockOpen';
const MAX_RECENT_SYMBOLS = 8;

const ALLOWED_PLATFORMS = new Set(PLATFORM_FILTER_OPTIONS.map((p) => p.id));

const dockPrefsListeners = new Set();
const recentSymbolsListeners = new Set();

function sanitizeDockPrefs(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { ...DEFAULT_DOCK_PREFS };
	}
	const defaultPlatform =
		typeof raw.defaultPlatform === 'string' &&
		ALLOWED_PLATFORMS.has(raw.defaultPlatform)
			? raw.defaultPlatform
			: DEFAULT_DOCK_PREFS.defaultPlatform;
	const liveEnrichment =
		typeof raw.liveEnrichment === 'boolean'
			? raw.liveEnrichment
			: DEFAULT_DOCK_PREFS.liveEnrichment;
	const semanticSearch =
		typeof raw.semanticSearch === 'boolean'
			? raw.semanticSearch
			: DEFAULT_DOCK_PREFS.semanticSearch;
	const rawLimit =
		typeof raw.maxResults === 'number'
			? raw.maxResults
			: typeof raw.maxResults === 'string' && raw.maxResults.trim() !== ''
				? Number(raw.maxResults)
				: NaN;
	const maxResults = Number.isFinite(rawLimit)
		? Math.max(5, Math.min(50, Math.round(rawLimit)))
		: DEFAULT_DOCK_PREFS.maxResults;

	return {
		defaultPlatform,
		liveEnrichment,
		semanticSearch,
		maxResults,
	};
}

function sanitizeRecentEntry(entry) {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
	const title = typeof entry.title === 'string' ? entry.title.trim() : '';
	const path = typeof entry.path === 'string' ? entry.path.trim() : '';
	if (!title || !path) return null;
	const framework =
		typeof entry.framework === 'string' && entry.framework.trim()
			? entry.framework.trim()
			: 'SwiftUI';
	const kind =
		typeof entry.kind === 'string' && entry.kind.trim()
			? entry.kind.trim()
			: 'symbol';
	const abstract =
		typeof entry.abstract === 'string' ? entry.abstract.trim() : '';
	return {
		id: typeof entry.id === 'string' && entry.id.trim() ? entry.id : path,
		title,
		framework,
		kind,
		path,
		abstract,
	};
}

export function loadDockOpenState(ctx) {
	try {
		if (ctx?.storage?.get) {
			const stored = ctx.storage.get(DOCK_OPEN_KEY, true);
			return typeof stored === 'boolean' ? stored : true;
		}
	} catch {}
	return true;
}

export function saveDockOpenState(ctx, isOpen) {
	const clean = Boolean(isOpen);
	try {
		if (ctx?.storage?.set) {
			ctx.storage.set(DOCK_OPEN_KEY, clean);
			return true;
		}
	} catch {}
	return false;
}

export function loadDockPrefs(ctx) {
	try {
		if (ctx?.storage?.get) {
			const stored = ctx.storage.get(PREFS_KEY, null);
			return sanitizeDockPrefs(stored);
		}
	} catch {}
	return { ...DEFAULT_DOCK_PREFS };
}

export function saveDockPrefs(ctx, nextPrefs) {
	const clean = sanitizeDockPrefs(nextPrefs);
	let persisted = false;
	try {
		if (ctx?.storage?.set) {
			ctx.storage.set(PREFS_KEY, clean);
			persisted = true;
		}
	} catch {}
	for (const fn of dockPrefsListeners) {
		try {
			fn(clean);
		} catch {}
	}
	return persisted;
}

export function resetDockPrefs(ctx) {
	const clean = { ...DEFAULT_DOCK_PREFS };
	try {
		if (ctx?.storage?.remove) {
			ctx.storage.remove(PREFS_KEY);
		} else if (ctx?.storage?.set) {
			ctx.storage.set(PREFS_KEY, clean);
		}
	} catch {}
	for (const fn of dockPrefsListeners) {
		try {
			fn(clean);
		} catch {}
	}
	return clean;
}

export function subscribeDockPrefs(listener) {
	if (typeof listener !== 'function') return () => {};
	dockPrefsListeners.add(listener);
	return () => {
		dockPrefsListeners.delete(listener);
	};
}

export function loadRecentSymbols(ctx) {
	try {
		if (ctx?.storage?.get) {
			const raw = ctx.storage.get(RECENTS_KEY, []);
			if (!Array.isArray(raw)) return [];
			const out = [];
			const seen = new Set();
			for (const item of raw) {
				const clean = sanitizeRecentEntry(item);
				if (clean && !seen.has(clean.path)) {
					seen.add(clean.path);
					out.push(clean);
					if (out.length >= MAX_RECENT_SYMBOLS) break;
				}
			}
			return out;
		}
	} catch {}
	return [];
}

export function recordRecentSymbol(ctx, item) {
	const clean = sanitizeRecentEntry(item);
	if (!clean) return loadRecentSymbols(ctx);
	const existing = loadRecentSymbols(ctx).filter((r) => r.path !== clean.path);
	const updated = [clean, ...existing].slice(0, MAX_RECENT_SYMBOLS);
	try {
		if (ctx?.storage?.set) {
			ctx.storage.set(RECENTS_KEY, updated);
		}
	} catch {}
	for (const fn of recentSymbolsListeners) {
		try {
			fn(updated);
		} catch {}
	}
	return updated;
}

export function clearRecentSymbols(ctx) {
	try {
		if (ctx?.storage?.remove) {
			ctx.storage.remove(RECENTS_KEY);
		} else if (ctx?.storage?.set) {
			ctx.storage.set(RECENTS_KEY, []);
		}
	} catch {}
	for (const fn of recentSymbolsListeners) {
		try {
			fn([]);
		} catch {}
	}
	return [];
}

export function subscribeRecentSymbols(listener) {
	if (typeof listener !== 'function') return () => {};
	recentSymbolsListeners.add(listener);
	return () => {
		recentSymbolsListeners.delete(listener);
	};
}

export function clearDockPrefsListeners() {
	dockPrefsListeners.clear();
	recentSymbolsListeners.clear();
}
