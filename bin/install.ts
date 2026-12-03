#!/usr/bin/env bun
/**
 * Puts a `relayer` command on your PATH: writes ~/.local/bin/relayer, a two-line script that runs this
 * checkout's command with the bun that ran this installer. Run it again after moving the folder or bun.
 * The script names bun by its full path because a background job or a remote shell may not have bun on its PATH.
 */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const wrapper = (bun: string, entry: string): string => `#!/bin/sh\nexec "${bun}" "${entry}" "$@"\n`;

if (import.meta.main) {
	if (process.argv.slice(2).some((a) => a === '--help' || a === '-h')) {
		console.log('Usage: bun run install:bin\n\nWrites ~/.local/bin/relayer, a small script that runs the relayer command from this folder.\nMake sure ~/.local/bin is on your PATH. Run it again if you move this folder.');
		process.exit(0);
	}
	const entry = resolve(import.meta.dir, '..', 'packages', 'cli', 'src', 'main.ts');
	const binDir = join(homedir(), '.local', 'bin');
	const target = join(binDir, 'relayer');
	await mkdir(binDir, { recursive: true });
	await writeFile(target, wrapper(process.execPath, entry));
	await chmod(target, 0o755);
	console.log(`Installed ${target}\nIt runs: ${process.execPath} ${entry}`);
	if (!(process.env.PATH ?? '').split(':').includes(binDir)) console.log(`\n${binDir} is not on your PATH yet. Add it, or run that file by its full path.`);
}
