/** Loads a Relay's entry module and checks it really has the functions the contract asks for. */
import { pathToFileURL } from 'node:url';
import type { Relay } from './spec.ts';

export class RelayLoadError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RelayLoadError';
	}
}

export type RelayImporter = (entryPath: string) => Promise<unknown>;

const importModule: RelayImporter = (entryPath) => import(pathToFileURL(entryPath).href);

export async function loadRelay(name: string, entryPath: string, importer: RelayImporter = importModule): Promise<Relay> {
	let mod: unknown;
	try {
		mod = await importer(entryPath);
	} catch (err) {
		const text = err instanceof Error ? err.message : String(err);
		const hint = /Cannot find (?:module|package)/i.test(text) ? ' One of its packages is not installed: run "bun install" in the Relay\'s folder.' : '';
		throw new RelayLoadError(`The ${name} Relay could not be loaded from ${entryPath}: ${text}.${hint}`);
	}
	const relay = (mod as { default?: unknown } | null)?.default;
	if (typeof relay !== 'object' || relay === null) throw new RelayLoadError(`The ${name} Relay's entry file (${entryPath}) has no default export. It must end with "export default" and the Relay object.`);
	const r = relay as Record<string, unknown>;
	const missing = ['receive', 'reply', 'pair'].filter((fn) => typeof r[fn] !== 'function');
	if (missing.length) throw new RelayLoadError(`The ${name} Relay is missing ${missing.map((m) => `${m}()`).join(' and ')}. Every Relay needs receive(), reply() and pair().`);
	for (const optional of ['check', 'working']) {
		if (r[optional] !== undefined && typeof r[optional] !== 'function') throw new RelayLoadError(`The ${name} Relay's "${optional}" must be a function or be left out.`);
	}
	return relay as Relay;
}
