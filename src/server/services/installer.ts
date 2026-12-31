import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import path, { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type InstallerTarget =
	| 'cursor'
	| 'claude-desktop'
	| 'claude'
	| 'windsurf'
	| 'antigravity'
	| 'vscode';

export type InstallMode = 'npx' | 'local';

export interface InstallServerConfig {
	command: string;
	args: string[];
	env?: Record<string, string>;
}

export interface ResolvePathOptions {
	homeDir?: string;
	appData?: string;
	platform?: NodeJS.Platform;
	pathExists?: (p: string) => boolean;
}

export interface InstallOptions {
	/** Target IDE / Agent */
	target: InstallerTarget | string;
	/** Installation mode: "npx" (default, portable) or "local" (repository launcher) */
	mode?: InstallMode;
	/** Custom config destination override */
	configPath?: string;
	/** Name of the MCP server key in mcpServers object (defaults to "apple-docs") */
	serverName?: string;
	/** Command to run (defaults to "node") */
	command?: string;
	/** Arguments for command (defaults to absolute path to bin/launcher.cjs) */
	args?: string[];
	/** Environment variables to pass to the MCP server */
	env?: Record<string, string>;
	/** Dry run mode: do not write to disk */
	dryRun?: boolean;
	/** Force overwrite without creating backup */
	force?: boolean;
	/** Injectable user home directory (for testing / multi-platform) */
	homeDir?: string;
	/** Injectable APPDATA directory (for Windows testing) */
	appData?: string;
	/** Injectable platform override (for testing) */
	platform?: NodeJS.Platform;
	/** Injectable path existence check (for testing) */
	pathExists?: (p: string) => boolean;
}

export interface InstallResult {
	target: string;
	configPath: string;
	createdNew: boolean;
	updatedExisting: boolean;
	serverName: string;
	serverConfig: InstallServerConfig;
	dryRun: boolean;
	backupPath?: string;
	configJson: string;
}

/**
 * Returns the absolute path to the repository root directory.
 */
export function getProjectRoot(): string {
	const __filename = fileURLToPath(import.meta.url);
	const __dirname = dirname(__filename);
	// src/server/services/installer.ts -> ../../../
	return resolve(__dirname, '../../../');
}

/**
 * Strips JSON comments and trailing commas to be forgiving of user configs.
 * Safely preserves string literals (including URLs like https://... and paths).
 */
export function cleanJsonComments(raw: string): string {
	let inString = false;
	let inSingleComment = false;
	let inMultiComment = false;
	let isEscaped = false;
	const chars: string[] = [];

	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		const next = raw[i + 1];

		if (inSingleComment) {
			if (ch === '\n' || ch === '\r') {
				inSingleComment = false;
				chars.push(ch);
			}
			continue;
		}

		if (inMultiComment) {
			if (ch === '*' && next === '/') {
				inMultiComment = false;
				i++; // skip '/'
			}
			continue;
		}

		if (inString) {
			chars.push(ch);
			if (isEscaped) {
				isEscaped = false;
			} else if (ch === '\\') {
				isEscaped = true;
			} else if (ch === '"') {
				inString = false;
			}
			continue;
		}

		// Outside comments and strings
		if (ch === '"') {
			inString = true;
			isEscaped = false;
			chars.push(ch);
		} else if (ch === '/' && next === '/') {
			inSingleComment = true;
			i++;
		} else if (ch === '/' && next === '*') {
			inMultiComment = true;
			i++;
		} else {
			chars.push(ch);
		}
	}

	const withoutComments = chars.join('');
	// Second pass: strip trailing commas before '}' or ']' ONLY outside strings
	const out: string[] = [];
	inString = false;
	isEscaped = false;
	for (let i = 0; i < withoutComments.length; i++) {
		const ch = withoutComments[i];
		if (inString) {
			out.push(ch);
			if (isEscaped) {
				isEscaped = false;
			} else if (ch === '\\') {
				isEscaped = true;
			} else if (ch === '"') {
				inString = false;
			}
			continue;
		}
		if (ch === '"') {
			inString = true;
			isEscaped = false;
			out.push(ch);
			continue;
		}
		if (ch === ',') {
			let j = i + 1;
			while (
				j < withoutComments.length &&
				(withoutComments[j] === ' ' ||
					withoutComments[j] === '\t' ||
					withoutComments[j] === '\n' ||
					withoutComments[j] === '\r')
			) {
				j++;
			}
			if (withoutComments[j] === '}' || withoutComments[j] === ']') {
				continue;
			}
		}
		out.push(ch);
	}

	return out.join('');
}

/**
 * Resolves standard configuration file path for a given target and OS platform.
 */
export function resolveTargetConfigPath(
	target: string,
	options: ResolvePathOptions = {},
): string {
	const platform = options.platform ?? process.platform;
	const p = platform === 'win32' ? path.win32 : path.posix;
	const pathExists = options.pathExists ?? existsSync;

	const home =
		options.homeDir ??
		(platform === 'win32'
			? (process.env.USERPROFILE ?? process.env.HOME ?? 'C:\\Users\\Default')
			: (process.env.HOME ?? process.env.USERPROFILE ?? '/home/user'));

	const appData =
		options.appData ??
		process.env.APPDATA ??
		p.join(home, 'AppData', 'Roaming');

	const normalizedTarget = target.toLowerCase().trim();

	switch (normalizedTarget) {
		case 'cursor': {
			if (platform === 'darwin') {
				const macPrimary = p.join(
					home,
					'Library/Application Support/Cursor/User/globalStorage/cursor.mcp/mcp.json',
				);
				const macFallback = p.join(home, '.cursor/mcp.json');
				if (pathExists(macFallback) && !pathExists(macPrimary)) {
					return macFallback;
				}
				return macPrimary;
			}
			if (platform === 'win32') {
				return p.join(
					appData,
					'Cursor',
					'User',
					'globalStorage',
					'cursor.mcp',
					'mcp.json',
				);
			}
			// Linux
			return p.join(
				home,
				'.config',
				'Cursor',
				'User',
				'globalStorage',
				'cursor.mcp',
				'mcp.json',
			);
		}

		case 'claude-desktop':
		case 'claude': {
			if (platform === 'darwin') {
				return p.join(
					home,
					'Library/Application Support/Claude/claude_desktop_config.json',
				);
			}
			if (platform === 'win32') {
				return p.join(appData, 'Claude', 'claude_desktop_config.json');
			}
			return p.join(home, '.config', 'Claude', 'claude_desktop_config.json');
		}

		case 'windsurf': {
			return p.join(home, '.codeium', 'windsurf', 'mcp_config.json');
		}

		case 'antigravity': {
			const primary = p.join(home, '.gemini', 'config', 'mcp_config.json');
			const legacy = p.join(home, '.gemini', 'antigravity', 'mcp_config.json');
			if (pathExists(legacy) && !pathExists(primary)) {
				return legacy;
			}
			return primary;
		}

		case 'vscode': {
			if (platform === 'darwin') {
				return p.join(home, 'Library/Application Support/Code/User/mcp.json');
			}
			if (platform === 'win32') {
				return p.join(appData, 'Code', 'User', 'mcp.json');
			}
			return p.join(home, '.config', 'Code', 'User', 'mcp.json');
		}

		default:
			throw new Error(
				`Unsupported target IDE/agent: "${target}". Supported targets: cursor, claude-desktop, windsurf, antigravity, vscode`,
			);
	}
}

function writeFileAtomic(filePath: string, content: string): void {
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
		renameSync(tmpPath, filePath);
	} catch (err) {
		try {
			unlinkSync(tmpPath);
		} catch {}
		throw err;
	}
}

/**
 * Installs or updates MCP server entry in target IDE / Agent configuration.
 */
export function installMcpServer(options: InstallOptions): InstallResult {
	const target = options.target.toLowerCase().trim();
	const configPath =
		options.configPath ??
		resolveTargetConfigPath(target, {
			homeDir: options.homeDir,
			appData: options.appData,
			platform: options.platform,
			pathExists: options.pathExists,
		});

	const serverName = options.serverName || 'apple-docs';
	const mode = options.mode ?? 'npx';

	let defaultCommand: string;
	let defaultArgs: string[];

	if (mode === 'local') {
		const projectRoot = getProjectRoot();
		const defaultLauncher = resolve(projectRoot, 'bin', 'launcher.cjs');
		defaultCommand = 'node';
		defaultArgs = [defaultLauncher];
	} else {
		defaultCommand = 'npx';
		defaultArgs = ['-y', 'apple-doc-plugin'];
	}

	const command = options.command || defaultCommand;
	const args = options.args || defaultArgs;

	const serverConfig: InstallServerConfig = {
		command,
		args,
		...(options.env && Object.keys(options.env).length > 0
			? { env: options.env }
			: {}),
	};

	let existingConfig: Record<string, any> = {};
	let createdNew = true;
	let updatedExisting = false;
	let backupPath: string | undefined;
	let originalRawContent: string | undefined;

	let configExists = false;
	try {
		const stat = lstatSync(configPath);
		if (stat.isSymbolicLink()) {
			throw new Error(
				`Refusing to read or modify symlink config path: "${configPath}"`,
			);
		}
		if (!stat.isFile()) {
			throw new Error(`Config path is not a regular file: "${configPath}"`);
		}
		configExists = true;
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
			throw err;
		}
	}

	if (configExists) {
		createdNew = false;
		try {
			originalRawContent = readFileSync(configPath, 'utf8');
			if (originalRawContent.trim()) {
				existingConfig = JSON.parse(cleanJsonComments(originalRawContent));
			}
		} catch (err) {
			if (!options.force) {
				throw new Error(
					`Failed to parse existing config at "${configPath}": ${err instanceof Error ? err.message : String(err)}. Use --force to replace.`,
				);
			}
			existingConfig = {};
		}
	}

	if (
		typeof existingConfig !== 'object' ||
		existingConfig === null ||
		Array.isArray(existingConfig)
	) {
		existingConfig = {};
	}

	if (
		!existingConfig.mcpServers ||
		typeof existingConfig.mcpServers !== 'object' ||
		Array.isArray(existingConfig.mcpServers)
	) {
		existingConfig.mcpServers = {};
	}

	if (existingConfig.mcpServers[serverName]) {
		updatedExisting = true;
	}

	existingConfig.mcpServers[serverName] = serverConfig;

	const formattedJson = `${JSON.stringify(existingConfig, null, 2)}\n`;

	if (!options.dryRun) {
		const targetDir = dirname(configPath);
		mkdirSync(targetDir, { recursive: true });

		if (!createdNew && !options.force && originalRawContent !== undefined) {
			backupPath = `${configPath}.bak`;
			try {
				try {
					const backupStat = lstatSync(backupPath);
					if (backupStat.isSymbolicLink()) {
						throw new Error(
							`Refusing to overwrite symlink backup: ${backupPath}`,
						);
					}
				} catch (err) {
					if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
						throw err;
					}
				}
				writeFileAtomic(backupPath, originalRawContent);
			} catch {
				// Non-fatal if backup cannot be written
				backupPath = undefined;
			}
		}

		writeFileAtomic(configPath, formattedJson);
	}

	return {
		target,
		configPath,
		createdNew,
		updatedExisting,
		serverName,
		serverConfig,
		dryRun: Boolean(options.dryRun),
		backupPath,
		configJson: formattedJson,
	};
}
