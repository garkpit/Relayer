/** Small JSON files on disk, written whole and swapped into place so a crash never leaves half a file. */
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function readJson<T>(path: string, fallback: T): Promise<T> {
	let text: string;
	try {
		text = await readFile(path, 'utf8');
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
		throw new Error(`Could not read ${path}: ${(err as Error).message}`);
	}
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(`${path} is not valid JSON. Fix it by hand or move it aside; Relayer will not overwrite a file it cannot read.`);
	}
}

/** Writes with owner-only permissions: these files hold who is allowed to talk to the assistant. */
export async function writeJson(path: string, value: unknown): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(tmp, `${JSON.stringify(value, null, '\t')}\n`, { mode: 0o600 });
	await chmod(tmp, 0o600);
	await rename(tmp, path);
}

const turns = new Map<string, Promise<unknown>>();

/**
 * Runs pieces of work on one file one after another, so two messages arriving together cannot both read
 * the file, each change it, and lose the other's change. This orders work inside one process. The
 * command line and the background job are separate processes; they touch the same file only when a
 * person runs a pairing command at the very moment a message arrives.
 */
export function inTurn<T>(path: string, work: () => Promise<T>): Promise<T> {
	const next = (turns.get(path) ?? Promise.resolve()).then(work, work);
	const settled = next.catch(() => undefined);
	turns.set(path, settled);
	void settled.then(() => {
		if (turns.get(path) === settled) turns.delete(path);
	});
	return next;
}
