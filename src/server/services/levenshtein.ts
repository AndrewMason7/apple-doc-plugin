/**
 * Levenshtein distance and fuzzy matching utilities for symbol typo suggestions.
 */

import { levenshteinDistance } from '../shared/string-distance.js';

export { levenshteinDistance };

export function similarityRatio(a: string, b: string): number {
	const maxLen = Math.max(a.length, b.length);
	if (maxLen === 0) return 1.0;
	const dist = levenshteinDistance(a, b);
	return 1.0 - dist / maxLen;
}
