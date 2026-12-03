/** Finds, loads and prepares Relays: the one place that turns a folder on disk into something Relayer can run. */
import { mkdir } from 'node:fs/promises';
import { discoverRelays, type DiscoveredRelay } from './discovery.ts';
import { relayStateDir, type Env, type RelayerPaths } from './env.ts';
import { ManifestInvalidError, RelayNotFoundError, SecretsMissingError } from './errors.ts';
import { loadRelay, type RelayImporter } from './loader.ts';
import { resolveSecrets } from './secrets.ts';
import type { Relay, RelayContext, RelayLog, RelayManifest } from './spec.ts';

export type LogLevel = 'info' | 'warn' | 'error';
/** Where Relayer's own log lines go. `source` is `relayer` or a Relay's name. */
export type LogSink = (level: LogLevel, source: string, message: string, data?: Record<string, unknown>) => void;

export interface LoadedRelay {
	readonly manifest: RelayManifest;
	readonly dir: string;
	readonly relay: Relay;
	readonly ctx: RelayContext;
}

export interface HostDeps {
	readonly paths: RelayerPaths;
	readonly env: Env;
	readonly log: LogSink;
	readonly importer?: RelayImporter;
}

export class RelayHost {
	private readonly loaded = new Map<string, Promise<LoadedRelay>>();
	private readonly stopper = new AbortController();

	constructor(private readonly deps: HostDeps) {}

	/** Aborted when Relayer is stopping; every Relay's context carries it. */
	get signal(): AbortSignal {
		return this.stopper.signal;
	}

	stop(): void {
		this.stopper.abort();
	}

	discover(): Promise<DiscoveredRelay[]> {
		return discoverRelays(this.deps.paths.relayDirs);
	}

	logFor(source: string): RelayLog {
		const { log } = this.deps;
		return {
			info: (m, d) => log('info', source, m, d),
			warn: (m, d) => log('warn', source, m, d),
			error: (m, d) => log('error', source, m, d)
		};
	}

	/** The named Relay, loaded once and ready to use. Throws with the fix when it cannot be. */
	load(name: string): Promise<LoadedRelay> {
		let pending = this.loaded.get(name);
		if (!pending) {
			pending = this.loadFresh(name);
			this.loaded.set(name, pending);
			pending.catch(() => this.loaded.delete(name));
		}
		return pending;
	}

	private async loadFresh(name: string): Promise<LoadedRelay> {
		const all = await this.discover();
		const hit = all.find((r) => r.ok && r.manifest.name === name);
		if (!hit || !hit.ok) {
			const broken = all.find((r) => !r.ok && r.dir.toLowerCase().endsWith(name.toLowerCase()));
			if (broken && !broken.ok) throw new ManifestInvalidError(broken.dir, broken.problems);
			throw new RelayNotFoundError(name, all.flatMap((r) => (r.ok ? [r.manifest.name] : [])));
		}
		const { paths, env } = this.deps;
		const secrets = await resolveSecrets(hit.manifest.secrets, env, paths.secretFiles);
		if (secrets.missing.length) throw new SecretsMissingError(name, secrets.missing, paths.secretFiles[0]!);
		const relay = await loadRelay(name, hit.entryPath, this.deps.importer);
		const stateDir = relayStateDir(paths, name);
		await mkdir(stateDir, { recursive: true, mode: 0o700 });
		return { manifest: hit.manifest, dir: hit.dir, relay, ctx: { secrets: secrets.values, stateDir, log: this.logFor(name), signal: this.signal } };
	}
}
