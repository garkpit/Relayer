import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { testHome, validManifest, writeRelayFolder, type TestHome } from '../../core/src/testing/fixtures.ts';
import { closest, COMMANDS, editDistance } from './commands.ts';
import { cliDoc } from './help.ts';
import { main, type Io } from './main.ts';

let home: TestHome;
const never = new Promise<void>(() => undefined);

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
	const out: string[] = [];
	const err: string[] = [];
	const io: Io = { env: home.env, out: (l) => out.push(l), err: (l) => err.push(l), outIsTTY: false, errIsTTY: false, self: ['bun', 'main.ts'], stopRequested: never };
	const code = await main(argv, io);
	return { code, out: out.join('\n'), err: err.join('\n') };
}

beforeEach(async () => {
	home = await testHome({ PIGEON_TOKEN: 'made-up-token' });
});
afterEach(() => home.cleanup());

describe('the relayer command', () => {
	test('with nothing typed it lists every command and exits 0', async () => {
		const r = await run();
		expect(r.code).toBe(0);
		for (const c of COMMANDS) expect(r.out).toContain(c.name);
		expect(r.out).not.toContain('\x1b[');
	});

	test('--help, -h and help all work, at the top and on every command', async () => {
		expect((await run('--help')).code).toBe(0);
		expect((await run('-h')).out).toBe((await run('help')).out);
		for (const c of COMMANDS) {
			const viaFlag = await run(c.name, '--help');
			const viaShort = await run(c.name, '-h');
			const viaHelp = await run('help', c.name);
			expect(viaFlag.code).toBe(0);
			expect(viaFlag.out).toBe(viaHelp.out);
			expect(viaShort.out).toBe(viaHelp.out);
			expect(viaHelp.out).toContain(`relayer ${c.name}`);
			expect(viaHelp.out).toContain('Examples');
			for (const f of c.flags) expect(viaHelp.out).toContain(`--${f.name}`);
		}
	});

	test('a misspelt command, flag or Relay gets a suggestion and the right exit code', async () => {
		const cmd = await run('strat');
		expect(cmd.code).toBe(2);
		expect(cmd.err).toContain('there is no command "strat". Did you mean "start"?');
		const flag = await run('list', '--jsn');
		expect(flag.code).toBe(2);
		expect(flag.err).toContain('has no flag --jsn. Did you mean --json?');
		expect(flag.err).toContain('Usage: relayer list [--json]');
		await writeRelayFolder(home.relaysDir, 'pigeon', validManifest());
		const relay = await run('pair', 'pigon', '--list');
		expect(relay.code).toBe(3);
		expect(relay.err).toContain('Did you mean "pigeon"?');
		const topic = await run('help', 'docter');
		expect(topic.err).toContain('Did you mean "doctor"?');
	});

	test('a missing or extra argument says what is needed', async () => {
		const missing = await run('unpair', 'pigeon');
		expect(missing.code).toBe(2);
		expect(missing.err).toContain('"relayer unpair" needs <relay> <sender-id>.');
		const extra = await run('list', 'everything');
		expect(extra.code).toBe(2);
		expect(extra.err).toContain('takes no arguments');
	});

	test('list --json shows the Relay with its name, version and transport; plain list reads as text', async () => {
		await writeRelayFolder(home.relaysDir, 'pigeon', validManifest());
		const json = await run('list', '--json');
		expect(json.code).toBe(0);
		expect(JSON.parse(json.out).relays[0]).toMatchObject({ name: 'pigeon', version: '0.1.0', transport: 'local' });
		const text = await run('list');
		expect(text.out).toContain('pigeon');
		expect(text.out).toContain('nobody yet: run "relayer pair pigeon"');
		expect(text.out).not.toContain('made-up-token');
	});

	test('list with nothing installed says where it looked', async () => {
		const r = await run('list');
		expect(r.code).toBe(0);
		expect(r.out).toContain('No Relays are installed.');
		expect(r.out).toContain(home.relaysDir);
	});

	test('doctor exits 1 with a clear reason when a secret is missing', async () => {
		await writeRelayFolder(home.relaysDir, 'pigeon', validManifest());
		home = { ...home, env: { ...home.env, PIGEON_TOKEN: undefined } };
		const r = await run('doctor', '--offline');
		expect(r.code).toBe(1);
		expect(r.out).toContain('Not set: PIGEON_TOKEN');
		expect(r.out).toContain('fix: Add PIGEON_TOKEN=…');
		const json = JSON.parse((await run('doctor', '--offline', '--json')).out);
		expect(json.ok).toBe(false);
	});

	test('a settings file with a mistake is reported with the file and the field', async () => {
		await Bun.write(join(home.env.RELAYER_HOME!, 'config.json'), JSON.stringify({ assistant: { timeoutSecs: 5 } }));
		const r = await run('list');
		expect(r.code).toBe(3);
		expect(r.err).toContain('config.json has a problem');
		expect(r.err).toContain('unknown setting "timeoutSecs"');
	});

	test('pair --list and unpair work from the command line', async () => {
		await writeRelayFolder(home.relaysDir, 'pigeon', validManifest());
		expect((await run('pair', 'pigeon', '--list')).out).toContain('Nobody is paired on pigeon.');
		const r = await run('unpair', 'pigeon', '12345');
		expect(r.code).toBe(1);
		expect(r.err).toContain('Sender 12345 is not paired on pigeon.');
	});

	test('start with nothing installed says so and exits 3', async () => {
		const r = await run('start');
		expect(r.code).toBe(3);
		expect(r.err).toContain('No Relays are installed');
	});
});

describe('suggestions', () => {
	test('swapped, missing, extra and wrong letters each count as one slip', () => {
		expect(editDistance('strat', 'start')).toBe(1);
		expect(editDistance('lst', 'list')).toBe(1);
		expect(editDistance('listt', 'list')).toBe(1);
		expect(editDistance('lisp', 'list')).toBe(1);
		expect(editDistance('list', 'list')).toBe(0);
	});

	test('nothing is suggested when what was typed is not close to anything', () => {
		expect(closest('banana', COMMANDS.map((c) => c.name))).toBeNull();
		expect(closest('doctr', COMMANDS.map((c) => c.name))).toBe('doctor');
	});
});

describe('docs', () => {
	test('docs/cli.md is what the command table says (run "bun run docs" if this fails)', async () => {
		expect(await Bun.file(join(import.meta.dir, '..', '..', '..', 'docs', 'cli.md')).text()).toBe(cliDoc());
	});
});
