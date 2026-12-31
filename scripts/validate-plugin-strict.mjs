#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_COMPONENTS = {
	mcpServers: 1,
	agents: 1,
	rules: 2,
	skills: 1,
};

export function validateAntigravityPluginReport(report) {
	const errors = [];

	if (!report || typeof report !== 'object') {
		throw new Error('Antigravity plugin report must be a JSON object.');
	}

	if (report.name !== 'apple-doc-plugin') {
		errors.push(
			`Expected report.name === "apple-doc-plugin", received ${JSON.stringify(report.name)}`,
		);
	}

	if (report.agentPluginsSpec !== false) {
		errors.push(
			`Expected report.agentPluginsSpec === false, received ${JSON.stringify(report.agentPluginsSpec)}`,
		);
	}

	const components = report.components;
	if (!components || typeof components !== 'object') {
		errors.push('Missing report.components object.');
	} else {
		for (const [key, expected] of Object.entries(EXPECTED_COMPONENTS)) {
			if (components[key] !== expected) {
				errors.push(
					`Expected report.components.${key} === ${expected}, received ${JSON.stringify(components[key])}`,
				);
			}
		}
	}

	const findings = Array.isArray(report.findings) ? report.findings : [];
	const unexpectedFindings = findings.filter(
		(finding) =>
			finding &&
			(finding.severity === 'error' ||
				(finding.severity === 'warning' && finding.file !== 'AGENTS.md')),
	);
	if (unexpectedFindings.length > 0) {
		errors.push(
			`Unexpected validation findings:\n${JSON.stringify(unexpectedFindings, null, 2)}`,
		);
	}

	if (errors.length > 0) {
		throw new Error(
			`Antigravity strict plugin validation failed:\n- ${errors.join('\n- ')}`,
		);
	}

	return report;
}

function runCli() {
	const repoRoot = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		'..',
	);
	const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : repoRoot;

	let rawOutput;
	try {
		rawOutput = execFileSync(
			'agy',
			['plugin', 'validate', '--json', targetDir],
			{ encoding: 'utf8' },
		);
	} catch (error) {
		if (error && error.code === 'ENOENT') {
			console.error(
				'Antigravity strict plugin validation failed: "agy" CLI was not found on PATH.',
			);
			process.exit(1);
		}

		const stdoutText =
			typeof error?.stdout === 'string' ? error.stdout.trim() : '';
		if (stdoutText.startsWith('{')) {
			rawOutput = stdoutText;
		} else {
			const stderrText =
				typeof error?.stderr === 'string' ? error.stderr.trim() : '';
			console.error(
				`Antigravity strict plugin validation failed while executing "agy plugin validate --json": ${stderrText || error?.message || String(error)}`,
			);
			process.exit(1);
		}
	}

	let report;
	try {
		report = JSON.parse(rawOutput);
	} catch (error) {
		console.error(
			`Antigravity strict plugin validation failed: could not parse JSON output from "agy plugin validate --json": ${error?.message || String(error)}`,
		);
		process.exit(1);
	}

	try {
		validateAntigravityPluginReport(report);
	} catch (error) {
		console.error(error?.message || String(error));
		process.exit(1);
	}

	const c = report.components;
	console.log(
		`Antigravity strict plugin validation passed: ${report.name} (mcpServers=${c.mcpServers}, agents=${c.agents}, rules=${c.rules}, skills=${c.skills})`,
	);
}

const isDirectRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	runCli();
}
