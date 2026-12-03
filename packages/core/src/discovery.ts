/**
 * Finds Relays: every folder directly inside a scanned folder that holds a `relay.json`. A folder whose
 * manifest is wrong is still reported, with what is wrong, so `relayer list` and `relayer doctor` can say so.
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { checkManifestText, type ManifestProblem } from './manifest.ts';
import type { RelayManifest } from './spec.ts';

export type DiscoveredRelay =
	| { readonly ok: true; readonly dir: string; readonly manifest: RelayManifest; readonly entryPath: string }
	| { readonly ok: false; readonly dir: string; readonly problems: readonly ManifestProblem[] };

export async function discoverRelays(dirs: readonly string[]): Promise<DiscoveredRelay[]> {
	const found: DiscoveredRelay[] = [];
	const seenDirs = new Set<string>();
	for (const base of dirs) {
		let names: string[];
		try {
			names = (await readdir(base)).sort();
		} catch (err) {
			if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) continue;
			throw new Error(`Could not look for Relays in ${base}: ${(err as Error).message}`);
		}
		for (const name of names) {
			if (name.startsWith('.')) continue;
			const dir = join(base, name);
			let text: string;
			try {
				text = await readFile(join(dir, 'relay.json'), 'utf8');
			} catch {
				continue;
			}
			// A linked folder and its target are the same Relay; report it once.
			const real = await realpath(dir).catch(() => dir);
			if (seenDirs.has(real)) continue;
			seenDirs.add(real);
			const checked = checkManifestText(text);
			if (!checked.ok) {
				found.push({ ok: false, dir, problems: checked.problems });
				continue;
			}
			const entryPath = resolve(real, checked.manifest.entry);
			const inside = entryPath.startsWith(real + sep);
			const isFile = inside && (await stat(entryPath).then((s) => s.isFile(), () => false));
			if (!isFile) {
				found.push({ ok: false, dir, problems: [{ field: 'entry', message: `points at "${checked.manifest.entry}", which is not a file inside ${dir}` }] });
				continue;
			}
			found.push({ ok: true, dir, manifest: checked.manifest, entryPath });
		}
	}
	// Two folders claiming one name: the first found keeps it, the rest are reported.
	const names = new Set<string>();
	return found.map((r): DiscoveredRelay => {
		if (!r.ok) return r;
		if (names.has(r.manifest.name)) return { ok: false, dir: r.dir, problems: [{ field: 'name', message: `"${r.manifest.name}" is already used by another Relay found earlier; rename one of them` }] };
		names.add(r.manifest.name);
		return r;
	});
}
