#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function chmodExecutable(
	targets,
	{ platform = process.platform, chmodSync = fs.chmodSync } = {},
) {
	if (platform === 'win32') {
		return false;
	}

	for (const target of targets) {
		if (!target) {
			continue;
		}
		chmodSync(target, 0o755);
	}

	return true;
}

const isDirectRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	chmodExecutable(process.argv.slice(2));
}
