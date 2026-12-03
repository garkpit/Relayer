#!/usr/bin/env bun
/** Writes docs/cli.md and relay.schema.json from their single definitions, or with --check fails when either is out of date. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { manifestJsonSchema } from '@garkpit/relayer-core';
import { cliDoc } from './help.ts';

const root = join(import.meta.dir, '..', '..', '..');
const targets: readonly { path: string; text: string }[] = [
	{ path: join(root, 'docs', 'cli.md'), text: cliDoc() },
	{ path: join(root, 'relay.schema.json'), text: `${JSON.stringify(manifestJsonSchema(), null, '\t')}\n` }
];
const check = process.argv.includes('--check');
let stale = 0;
for (const t of targets) {
	const current = await readFile(t.path, 'utf8').catch(() => null);
	if (current === t.text) continue;
	if (check) {
		console.error(`${t.path} is out of date. Run "bun run docs" and commit the result.`);
		stale++;
	} else {
		await mkdir(dirname(t.path), { recursive: true });
		await writeFile(t.path, t.text);
		console.log(`wrote ${t.path}`);
	}
}
process.exit(stale ? 1 : 0);
