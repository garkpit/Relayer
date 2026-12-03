/**
 * Finds the secrets a Relay's manifest declares. Looked for, in order: the process environment, then
 * Relayer's own `secrets.env` (private to this computer), then the LifeOS `.env`. A Relay is handed only
 * the names it declared, never the whole environment.
 */
import { readFile } from 'node:fs/promises';
import type { Env } from './env.ts';
import type { SecretSpec } from './spec.ts';

/** Reads `NAME=value` lines. Quotes around a value are removed; `#` lines and blank lines are skipped. */
export function parseEnvText(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
		if (!m) continue;
		let value = m[2] ?? '';
		const quoted = /^(["'])(.*)\1$/.exec(value);
		if (quoted) value = quoted[2] ?? '';
		else value = value.replace(/\s+#.*$/, '');
		out[m[1]!] = value;
	}
	return out;
}

export interface ResolvedSecrets {
	readonly values: Readonly<Record<string, string>>;
	/** Required secrets that were found nowhere. */
	readonly missing: readonly SecretSpec[];
	/** Where each found secret came from: `environment` or the file's path. Never the value. */
	readonly sources: Readonly<Record<string, string>>;
}

export async function resolveSecrets(specs: readonly SecretSpec[], env: Env, files: readonly string[]): Promise<ResolvedSecrets> {
	const fromFiles: { path: string; values: Record<string, string> }[] = [];
	for (const path of files) {
		try {
			fromFiles.push({ path, values: parseEnvText(await readFile(path, 'utf8')) });
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Could not read the secrets file ${path}: ${(err as Error).message}`);
		}
	}
	const values: Record<string, string> = {};
	const sources: Record<string, string> = {};
	const missing: SecretSpec[] = [];
	for (const spec of specs) {
		const fromEnv = env[spec.name]?.trim();
		if (fromEnv) {
			values[spec.name] = fromEnv;
			sources[spec.name] = 'environment';
			continue;
		}
		const hit = fromFiles.find((f) => f.values[spec.name]?.trim());
		if (hit) {
			values[spec.name] = hit.values[spec.name]!.trim();
			sources[spec.name] = hit.path;
		} else if (spec.required) missing.push(spec);
	}
	return { values, missing, sources };
}
