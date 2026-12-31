/**
 * Embedding model identifier normalization and compatibility helpers shared
 * across database and service layers.
 */

export function normalizeEmbeddingModelId(
	raw: string | null | undefined,
): string {
	if (!raw || typeof raw !== 'string') return '';
	return raw
		.trim()
		.replace(/^models\//i, '')
		.toLowerCase();
}

export function areEmbeddingModelsCompatible(
	storedModel: string | null | undefined,
	queryModel: string | null | undefined,
): boolean {
	const s = normalizeEmbeddingModelId(storedModel);
	const q = normalizeEmbeddingModelId(queryModel);
	if (!s || s === 'unknown' || s === 'none') return true;
	if (!q || q === 'unknown' || q === 'none') return true;
	return s === q;
}
