import type {
	DocCContentNode,
	DocCInlineContent,
	DocCPrimaryContentSection,
} from './types/index.js';

const INVISIBLE_CHARS_RE = /[\p{Cc}\p{Cf}]/gu;
const BACKTICK_RUN_RE = /`+/g;

/**
 * Strip C0/C1 control characters (Cc) and invisible Unicode format/bidi
 * characters (Cf) while preserving newlines (`\n`) and tabs (`\t`).
 */
export const stripInvisibleChars = (text: string): string => {
	if (!text) {
		return '';
	}
	return text.replace(INVISIBLE_CHARS_RE, (ch) =>
		ch === '\n' || ch === '\t' ? ch : '',
	);
};

const getMaxBacktickRun = (text: string): number => {
	let max = 0;
	const matches = text.match(BACKTICK_RUN_RE);
	if (matches) {
		for (const run of matches) {
			if (run.length > max) {
				max = run.length;
			}
		}
	}
	return max;
};

/**
 * Render a fenced code block with a dynamic backtick fence longer than any
 * backtick run inside `code`, preventing Markdown fence breakout.
 */
export const formatCodeFence = (code: string, lang = 'swift'): string => {
	const cleanCode = stripInvisibleChars(code);
	const safeLang = stripInvisibleChars(lang).replace(/[^A-Za-z0-9_+-]/g, '');
	const fenceLen = Math.max(3, getMaxBacktickRun(cleanCode) + 1);
	const fence = '`'.repeat(fenceLen);
	return `${fence}${safeLang}\n${cleanCode}\n${fence}`;
};

/**
 * Render inline code with dynamic backtick delimiters so embedded backticks
 * cannot break out of inline code spans.
 */
export const formatInlineCode = (code: string): string => {
	const clean = stripInvisibleChars(code);
	const delim = '`'.repeat(getMaxBacktickRun(clean) + 1);
	if (clean.startsWith('`') || clean.endsWith('`')) {
		return `${delim} ${clean} ${delim}`;
	}
	return `${delim}${clean}${delim}`;
};

const isSafeMarkdownLinkDestination = (dest: string): boolean => {
	if (!dest || /[\s\u0000-\u001f\u007f]/.test(dest)) {
		return false;
	}

	if (dest.startsWith('/documentation/')) {
		return !dest.includes('..') && !dest.includes('\\');
	}

	try {
		const parsed = new URL(dest);
		if (parsed.protocol === 'https:') {
			return Boolean(parsed.hostname);
		}
		if (parsed.protocol === 'doc:') {
			return (
				dest.toLowerCase().startsWith('doc://') && dest.length > 'doc://'.length
			);
		}
		return false;
	} catch {
		return false;
	}
};

const escapeMarkdownLinkTitle = (title: string): string =>
	title.replace(/\n+/g, ' ').replace(/([[\]])/g, '\\$1');

const escapeMarkdownLinkDest = (dest: string): string =>
	dest
		.replace(/\(/g, '%28')
		.replace(/\)/g, '%29')
		.replace(/\[/g, '%5B')
		.replace(/\]/g, '%5D');

export const formatInlineContent = (nodes?: DocCInlineContent[]): string => {
	if (!nodes || !Array.isArray(nodes)) {
		return '';
	}

	return nodes
		.map((node) => {
			if (!node || typeof node !== 'object') {
				return '';
			}
			if (node.type === 'text') {
				return stripInvisibleChars(node.text ?? '');
			}
			if (node.type === 'codeVoice') {
				return formatInlineCode(node.code ?? '');
			}
			if (node.type === 'reference') {
				const title =
					node.title ||
					node.identifier?.split('/').pop()?.replace(/-/g, ' ') ||
					'reference';
				return formatInlineCode(title);
			}
			if (node.type === 'emphasis') {
				return `*${formatInlineContent(node.inlineContent)}*`;
			}
			if (node.type === 'strong') {
				return `**${formatInlineContent(node.inlineContent)}**`;
			}
			if (node.type === 'link') {
				const rawDest = stripInvisibleChars(node.destination || '').trim();
				const rawTitle = stripInvisibleChars(node.title || '').trim();
				if (isSafeMarkdownLinkDestination(rawDest)) {
					const safeTitle = escapeMarkdownLinkTitle(rawTitle || rawDest);
					const safeDest = escapeMarkdownLinkDest(rawDest);
					return `[${safeTitle}](${safeDest})`;
				}
				return (rawTitle || 'Link').replace(/\n+/g, ' ');
			}
			if (node.inlineContent) {
				return formatInlineContent(node.inlineContent);
			}
			return stripInvisibleChars(node.text ?? '');
		})
		.join('');
};

export const formatContentNodes = (nodes?: DocCContentNode[]): string => {
	if (!nodes || !Array.isArray(nodes)) {
		return '';
	}

	const parts: string[] = [];

	for (const node of nodes) {
		if (!node || typeof node !== 'object') {
			continue;
		}

		if (node.type === 'paragraph') {
			const text = formatInlineContent(node.inlineContent).trim();
			if (text) {
				parts.push(text);
			}
		} else if (node.type === 'heading') {
			const level = Math.min(Math.max(node.level ?? 2, 1), 6);
			const hashes = '#'.repeat(level);
			const headingText = stripInvisibleChars(node.text || '').replace(
				/\n+/g,
				' ',
			);
			parts.push(`${hashes} ${headingText}`);
		} else if (node.type === 'codeListing') {
			const lang = node.syntax || 'swift';
			const code = Array.isArray(node.code) ? node.code.join('\n') : '';
			parts.push(formatCodeFence(code, lang));
		} else if (node.type === 'unorderedList' && Array.isArray(node.items)) {
			const listItems = node.items
				.map((item) => `- ${formatContentNodes(item.content).trim()}`)
				.filter(Boolean)
				.join('\n');
			if (listItems) {
				parts.push(listItems);
			}
		} else if (node.type === 'orderedList' && Array.isArray(node.items)) {
			const listItems = node.items
				.map(
					(item, idx) =>
						`${idx + 1}. ${formatContentNodes(item.content).trim()}`,
				)
				.filter(Boolean)
				.join('\n');
			if (listItems) {
				parts.push(listItems);
			}
		} else if (node.type === 'aside') {
			const style =
				stripInvisibleChars(node.style || 'NOTE')
					.toUpperCase()
					.replace(/[^A-Z]/g, '') || 'NOTE';
			const content = formatContentNodes(node.content).trim();
			if (content) {
				parts.push(`> [!${style}]\n> ${content.replace(/\n/g, '\n> ')}`);
			}
		}
	}

	return parts.join('\n\n');
};

export const formatDeclaration = (
	sections?: DocCPrimaryContentSection[],
): string | undefined => {
	if (!sections || !Array.isArray(sections)) {
		return undefined;
	}

	const declSection = sections.find((s) => s.kind === 'declarations');
	if (
		!declSection ||
		!Array.isArray(declSection.declarations) ||
		declSection.declarations.length === 0
	) {
		return undefined;
	}

	const firstDecl = declSection.declarations[0];
	if (
		!firstDecl ||
		!Array.isArray(firstDecl.tokens) ||
		firstDecl.tokens.length === 0
	) {
		return undefined;
	}

	const lang = firstDecl.languages?.[0] || 'swift';
	const rawCode = firstDecl.tokens
		.map((t) => t.text)
		.join('')
		.trim();
	if (!rawCode) {
		return undefined;
	}

	return formatCodeFence(rawCode, lang);
};

export const formatDeprecation = (
	summary?: DocCContentNode[],
): string | undefined => {
	if (!summary || !Array.isArray(summary) || summary.length === 0) {
		return undefined;
	}

	const content = formatContentNodes(summary).trim();
	if (!content) {
		return undefined;
	}

	return `> [!WARNING]\n> **Deprecated**: ${content.replace(/\n/g, '\n> ')}`;
};

export const formatParameters = (
	sections?: DocCPrimaryContentSection[],
): string | undefined => {
	if (!sections || !Array.isArray(sections)) {
		return undefined;
	}

	const paramsSection = sections.find((s) => s.kind === 'parameters');
	if (
		!paramsSection ||
		!Array.isArray(paramsSection.parameters) ||
		paramsSection.parameters.length === 0
	) {
		return undefined;
	}

	const items = paramsSection.parameters
		.map((param) => {
			const safeName = formatInlineCode(param.name);
			const desc = formatContentNodes(param.content).trim();
			return desc ? `- ${safeName}: ${desc}` : `- ${safeName}`;
		})
		.filter(Boolean);

	if (items.length === 0) {
		return undefined;
	}

	return `### Parameters\n${items.join('\n')}`;
};

export const formatDiscussion = (
	sections?: DocCPrimaryContentSection[],
): string | undefined => {
	if (!sections || !Array.isArray(sections)) {
		return undefined;
	}

	const contentSections = sections.filter((s) => s.kind === 'content');
	if (!contentSections.length) {
		return undefined;
	}

	const textBlocks = contentSections
		.map((s) => formatContentNodes(s.content).trim())
		.filter(Boolean);

	if (!textBlocks.length) {
		return undefined;
	}

	return textBlocks.join('\n\n');
};
