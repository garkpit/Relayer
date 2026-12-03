/**
 * Where Relayer keeps things and where it looks for Relays and secrets. Every location comes from the
 * environment handed in, so tests point it at a temporary folder and nothing here names a real home path.
 */
import { join } from 'node:path';

export interface RelayerPaths {
	/** Relayer's own folder: settings, pairings, sessions, logs. Private to this computer. */
	readonly home: string;
	/** Folders scanned for Relays. Each child folder holding a `relay.json` is one Relay. */
	readonly relayDirs: readonly string[];
	/** Files read for secrets, first match wins. */
	readonly secretFiles: readonly string[];
	/** Where the assistant runs from: the Claude Code configuration folder LifeOS lives in. */
	readonly assistantDir: string;
}

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * RELAYER_HOME        Relayer's folder (default ~/.config/relayer)
 * RELAYER_RELAY_DIRS  extra folders to scan, separated by ":" (scanned before the skills folder)
 * CLAUDE_CONFIG_DIR   the Claude Code configuration folder (default ~/.claude)
 */
export function resolvePaths(env: Env): RelayerPaths {
	const userHome = env.HOME;
	if (!userHome) throw new Error('HOME is not set, so Relayer cannot tell where its files live. Set HOME or RELAYER_HOME.');
	const home = env.RELAYER_HOME?.trim() || join(userHome, '.config', 'relayer');
	const assistantDir = env.CLAUDE_CONFIG_DIR?.trim() || join(userHome, '.claude');
	const extra = (env.RELAYER_RELAY_DIRS ?? '').split(':').map((s) => s.trim()).filter(Boolean);
	return {
		home,
		relayDirs: [...extra, join(assistantDir, 'skills')],
		secretFiles: [join(home, 'secrets.env'), join(assistantDir, '.env')],
		assistantDir
	};
}

/** A Relay's private folder for anything it must remember. */
export const relayStateDir = (paths: RelayerPaths, relay: string): string => join(paths.home, 'state', relay);
