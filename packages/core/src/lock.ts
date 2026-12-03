/**
 * One listener at a time. A channel such as a Telegram bot can be listened to by one program only, so
 * `relayer start` writes its process number to a file and a second copy refuses to start. A file left
 * behind by a process that has gone is ignored and replaced.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { RelayerPaths } from './env.ts';

export const runnerLockPath = (paths: RelayerPaths): string => join(paths.home, 'state', 'runner.pid');

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		// EPERM: the process exists but belongs to someone else.
		return (err as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/** The process number of the Relayer that is listening now, or null. */
export async function runnerPid(paths: RelayerPaths): Promise<number | null> {
	const text = await readFile(runnerLockPath(paths), 'utf8').catch(() => '');
	const pid = Number(text.trim());
	return Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : null;
}

export class AlreadyRunningError extends Error {
	readonly code = 'already-running';
	constructor(public readonly pid: number) {
		super(`Relayer is already listening on this computer (process ${pid}). Only one copy can listen at a time.`);
		this.name = 'AlreadyRunningError';
	}
}

/** Claims the listener's place for this process. Returns the function that gives it up. */
export async function claimRunner(paths: RelayerPaths, pid: number = process.pid): Promise<() => Promise<void>> {
	const path = runnerLockPath(paths);
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await writeFile(path, `${pid}\n`, { flag: 'wx', mode: 0o600 });
			return async () => {
				const holder = Number((await readFile(path, 'utf8').catch(() => '')).trim());
				if (holder === pid) await rm(path, { force: true });
			};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
			const holder = await runnerPid(paths);
			if (holder !== null && holder !== pid) throw new AlreadyRunningError(holder);
			await rm(path, { force: true });
		}
	}
	throw new Error(`Could not claim ${path}. Remove it by hand if no Relayer is running.`);
}
