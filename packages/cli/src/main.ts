#!/usr/bin/env bun
/**
 * The `relayer` command. A thin door: it reads what was typed, sends one request through the mediator
 * and prints the answer. Nothing is decided here.
 */
import { parseArgs } from 'node:util';
import {
	AlreadyRunningError,
	BeginPairingCommandRequestDto,
	CheckHealthQueryRequestDto,
	claimRunner,
	ConfigError,
	createRelayer,
	InstallServiceCommandRequestDto,
	ListPairedQueryRequestDto,
	ListRelaysQueryRequestDto,
	ManifestInvalidError,
	RelayLoadError,
	RelayNotFoundError,
	runnerPid,
	runRelays,
	SecretsMissingError,
	UninstallServiceCommandRequestDto,
	UnpairSenderCommandRequestDto,
	type Env,
	type LogSink,
	type Relayer
} from '@garkpit/relayer-core';
import { closest, COMMANDS, findCommand, type CommandSpec } from './commands.ts';
import { commandHelp, overview, usageLine } from './help.ts';
import { columns, makeStyle, wantsColour, type Style } from './style.ts';

export interface Io {
	readonly env: Env;
	readonly out: (line: string) => void;
	readonly err: (line: string) => void;
	readonly outIsTTY: boolean;
	readonly errIsTTY: boolean;
	/** The full command that runs this program, for the background job: [bun, this file]. */
	readonly self: readonly string[];
	/** Resolves when the person asks to stop (Ctrl-C) or the system does. */
	readonly stopRequested: Promise<void>;
}

class UsageError extends Error {
	constructor(
		message: string,
		public readonly command: CommandSpec | null
	) {
		super(message);
	}
}

interface Parsed {
	readonly positionals: string[];
	readonly flags: Record<string, boolean>;
}

function parse(command: CommandSpec, argv: string[]): Parsed {
	const options: Record<string, { type: 'boolean'; short?: string }> = { help: { type: 'boolean', short: 'h' } };
	for (const f of command.flags) options[f.name] = { type: 'boolean', ...(f.short ? { short: f.short } : {}) };
	try {
		const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
		return { positionals, flags: values as Record<string, boolean> };
	} catch (err) {
		const typed = /Unknown option '(-{1,2}[^']+)'/.exec((err as Error).message)?.[1];
		if (!typed) throw new UsageError((err as Error).message, command);
		const known = ['help', ...command.flags.map((f) => f.name)];
		const near = closest(typed.replace(/^-+/, ''), known);
		throw new UsageError(`"relayer ${command.name}" has no flag ${typed}.${near ? ` Did you mean --${near}?` : ''}`, command);
	}
}

const when = (iso: string): string => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

async function runList(app: Relayer, io: Io, s: Style, json: boolean): Promise<number> {
	const res = await app.mediator.send(new ListRelaysQueryRequestDto());
	if (json) return io.out(JSON.stringify(res, null, 2)), 0;
	if (res.relays.length === 0) {
		io.out(`No Relays are installed.\n\nRelayer looked in:\n${res.searched.map((d) => `  ${d}`).join('\n')}\n\nA Relay is a folder holding a relay.json. Put one in a folder above, or set RELAYER_RELAY_DIRS to the folder that holds it.`);
		return 0;
	}
	for (const r of res.relays) {
		if (!r.ok) {
			io.out(`${s.red('✗')} ${s.bold(r.dir)}\n${r.problems.map((p) => `    relay.json: ${p.field} ${p.message}`).join('\n')}\n`);
			continue;
		}
		const missing = r.secrets.filter((x) => x.required && !x.present);
		const ready = missing.length === 0 && r.paired > 0;
		io.out(`${ready ? s.green('✓') : s.yellow('!')} ${s.bold(r.name)}  ${s.dim(`${r.title} ${r.version}`)}`);
		io.out(
			columns([
				['what', r.description],
				['arrives by', r.transport === 'long-poll' ? 'long-poll (asks the service for new messages; opens no port)' : r.transport + (r.listen ? ` (listens on port ${r.listen})` : '')],
				['connects to', r.network.join(', ') || 'nothing'],
				['secrets', r.secrets.length ? r.secrets.map((x) => `${x.name} ${x.present ? 'set' : x.required ? s.red('NOT SET') : 'not set (optional)'}`).join(', ') : 'none needed'],
				['paired', r.paired ? `${r.paired} sender${r.paired === 1 ? '' : 's'}` : s.yellow(`nobody yet: run "relayer pair ${r.name}"`)],
				['folder', r.dir]
			]).join('\n') + '\n'
		);
	}
	return 0;
}

async function runDoctor(app: Relayer, io: Io, s: Style, json: boolean, live: boolean): Promise<number> {
	const res = await app.mediator.send(new CheckHealthQueryRequestDto(live));
	if (json) return io.out(JSON.stringify(res, null, 2)), res.ok ? 0 : 1;
	for (const c of res.checks) {
		const mark = c.status === 'ok' ? s.green('✓') : c.status === 'fail' ? s.red('✗') : s.yellow('!');
		io.out(`${mark} ${s.bold(c.label)}: ${c.detail}`);
		if (c.fix) io.out(`    ${s.dim('fix:')} ${c.fix}`);
	}
	const failed = res.checks.filter((c) => c.status === 'fail').length;
	io.out('');
	io.out(res.ok ? s.green('Everything needed is in place.') : s.red(`${failed} problem${failed === 1 ? '' : 's'} would stop messages getting through.`));
	return res.ok ? 0 : 1;
}

async function runPairList(app: Relayer, io: Io, relay: string, json: boolean): Promise<number> {
	const res = await app.mediator.send(new ListPairedQueryRequestDto(relay));
	if (json) return io.out(JSON.stringify(res, null, 2)), 0;
	if (res.paired.length === 0) io.out(`Nobody is paired on ${relay}. Run "relayer pair ${relay}" to pair your account.`);
	else io.out([`Paired on ${relay}:`, ...columns(res.paired.map((p) => [p.id, `${p.name ?? '(no name)'}, since ${when(p.pairedAt)}`] as const))].join('\n'));
	if (res.codeWaiting) io.out('\nA pairing code is waiting to be used.');
	return 0;
}

async function runPair(app: Relayer, io: Io, s: Style, relay: string, flags: Record<string, boolean>): Promise<number> {
	if (flags.list) return runPairList(app, io, relay, Boolean(flags.json));
	const before = new Set((await app.mediator.send(new ListPairedQueryRequestDto(relay))).paired.map((p) => `${p.id}@${p.pairedAt}`));
	const begun = await app.mediator.send(new BeginPairingCommandRequestDto(relay));
	const listening = (await runnerPid(app.paths)) !== null;
	if (flags.json) return io.out(JSON.stringify({ ...begun, relayerListening: listening }, null, 2)), 0;
	io.out(`Pairing code for ${begun.title}:  ${s.bold(begun.code.slice(0, 4) + ' ' + begun.code.slice(4))}\n`);
	io.out(`${begun.instructions}\nThe code works once and runs out in ${begun.minutes} minutes (at ${new Date(begun.expiresAt).toLocaleTimeString('en-GB', { timeStyle: 'short' })}).`);
	if (flags['no-wait']) {
		if (!listening) io.out(s.yellow('\nRelayer is not running, so nothing will receive the code. Start it with "relayer start" or "relayer install-launchd".'));
		return 0;
	}
	// If nothing is listening, listen here for as long as the code lasts.
	let release: (() => Promise<void>) | null = null;
	let listener: Promise<unknown> | null = null;
	if (!listening) {
		release = await claimRunner(app.paths);
		listener = runRelays(app.host, app.mediator, { only: [relay] });
	}
	io.out(s.dim(`\nWaiting for the code${listening ? '' : ' (listening here until it arrives)'}. Ctrl-C to give up.`));
	let stopped = false;
	void io.stopRequested.then(() => (stopped = true));
	let paired: { id: string; name: string | null } | null = null;
	try {
		while (!stopped) {
			const now = await app.mediator.send(new ListPairedQueryRequestDto(relay));
			const fresh = now.paired.find((p) => !before.has(`${p.id}@${p.pairedAt}`));
			if (fresh) {
				paired = fresh;
				break;
			}
			if (!now.codeWaiting) break;
			await Promise.race([new Promise((r) => setTimeout(r, 1000)), io.stopRequested]);
		}
	} finally {
		app.host.stop();
		await listener;
		await release?.();
	}
	if (paired) {
		io.out(s.green(`\nPaired: ${paired.name ?? 'sender'} (${paired.id}). Their messages now reach your assistant.`));
		if (!listening) io.out('Relayer is not running in the background yet: "relayer install-launchd" keeps it running, or "relayer start" runs it in a terminal.');
		return 0;
	}
	io.out(stopped ? '\nStopped. The code no longer works.' : s.yellow('\nThe code ran out before it was used. Run the command again for a new one.'));
	return 1;
}

async function runStart(io: Io, s: Style, jsonLines: boolean): Promise<number> {
	const log: LogSink = (level, source, message, data) => {
		if (jsonLines) return io.out(JSON.stringify({ at: new Date().toISOString(), level, source, message, ...(data ?? {}) }));
		const colour = level === 'error' ? s.red : level === 'warn' ? s.yellow : s.dim;
		const extra = data && Object.keys(data).length ? '  ' + s.dim(Object.entries(data).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ')) : '';
		io.out(`${s.dim(new Date().toLocaleTimeString('en-GB'))} ${colour(level.padEnd(5))} ${s.cyan(source)}  ${message}${extra}`);
	};
	const app = await createRelayer({ env: io.env, log });
	const release = await claimRunner(app.paths);
	void io.stopRequested.then(() => {
		log('info', 'relayer', 'stopping');
		app.host.stop();
	});
	try {
		const report = await runRelays(app.host, app.mediator);
		if (report.started.length === 0) {
			io.err(report.failed.length ? `No Relay could be started:\n${report.failed.map((f) => `  ${f.relay}: ${f.reason}`).join('\n')}\nRun "relayer doctor" for what to fix.` : 'No Relays are installed, so there is nothing to listen on. Run "relayer list" to see where Relayer looks.');
			return 3;
		}
		return 0;
	} finally {
		await release();
	}
}

/** Runs one command line. Returns the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
	const s = makeStyle(wantsColour(io.outIsTTY, io.env));
	const es = makeStyle(wantsColour(io.errIsTTY, io.env));
	const [first, ...rest] = argv;
	if (first === undefined || first === '--help' || first === '-h') return io.out(overview(s)), 0;
	const command = findCommand(first);
	if (!command) {
		const near = closest(first.replace(/^-+/, ''), COMMANDS.map((c) => c.name));
		io.err(`${es.red('relayer:')} there is no command "${first}".${near ? ` Did you mean "${near}"?` : ''}\nRun "relayer help" for the list of commands.`);
		return 2;
	}
	try {
		const { positionals, flags } = parse(command, rest);
		if (flags.help) return io.out(commandHelp(command, s)), 0;
		if (positionals.length < command.minArgs) throw new UsageError(`"relayer ${command.name}" needs ${command.args}.`, command);
		if (positionals.length > command.maxArgs) throw new UsageError(`"relayer ${command.name}" takes ${command.maxArgs === 0 ? 'no arguments' : `only ${command.args}`}, but got "${positionals.slice(command.maxArgs).join(' ')}" as well.`, command);
		const json = Boolean(flags.json);

		if (command.name === 'help') {
			const topic = positionals[0];
			if (!topic) return io.out(overview(s)), 0;
			const about = findCommand(topic);
			if (!about) {
				const near = closest(topic, COMMANDS.map((c) => c.name));
				throw new UsageError(`There is no command "${topic}" to show help for.${near ? ` Did you mean "${near}"?` : ''}`, null);
			}
			return io.out(commandHelp(about, s)), 0;
		}
		if (command.name === 'start') return await runStart(io, s, json || !io.outIsTTY);

		const app = await createRelayer({ env: io.env });
		switch (command.name) {
			case 'list':
				return await runList(app, io, s, json);
			case 'doctor':
				return await runDoctor(app, io, s, json, !flags.offline);
			case 'pair':
				return await runPair(app, io, s, positionals[0]!, flags);
			case 'unpair': {
				const res = await app.mediator.send(new UnpairSenderCommandRequestDto(positionals[0]!, positionals[1]!));
				io.out(json ? JSON.stringify(res, null, 2) : `Unpaired ${res.senderId} from ${res.relay}. ${res.remaining ? `${res.remaining} still paired.` : 'Nobody is paired on it now.'}`);
				return 0;
			}
			case 'install-launchd': {
				const res = await app.mediator.send(new InstallServiceCommandRequestDto([...io.self, 'start']));
				if (json) io.out(JSON.stringify(res, null, 2));
				else io.out([res.running ? s.green('Relayer is running in the background.') : s.yellow('The background job is set up but not running yet; check the log.'), ...columns([['job', res.label], ['file', res.plistPath], ['log', res.logPath]])].join('\n'));
				return res.running ? 0 : 1;
			}
			case 'uninstall-launchd': {
				const res = await app.mediator.send(new UninstallServiceCommandRequestDto());
				io.out(json ? JSON.stringify(res, null, 2) : res.removed ? 'The background job is stopped and removed. Pairings, settings and logs are kept.' : 'There was no background job to remove.');
				return 0;
			}
		}
		return 0;
	} catch (err) {
		if (err instanceof UsageError) {
			io.err(`${es.red('relayer:')} ${err.message}`);
			if (err.command) io.err(`Usage: ${usageLine(err.command)}\nRun "relayer help ${err.command.name}" for the details.`);
			return 2;
		}
		if (err instanceof RelayNotFoundError) {
			const near = closest(err.wanted, err.known);
			io.err(`${es.red('relayer:')} ${err.message}${near ? ` Did you mean "${near}"?` : ''}`);
			return 3;
		}
		if (err instanceof ManifestInvalidError || err instanceof SecretsMissingError || err instanceof ConfigError || err instanceof RelayLoadError) return io.err(`${es.red('relayer:')} ${err.message}`), 3;
		if (err instanceof AlreadyRunningError) return io.err(`${es.red('relayer:')} ${err.message}\nStop that one first (Ctrl-C in its terminal, or "relayer uninstall-launchd" for the background job).`), 4;
		io.err(`${es.red('relayer:')} ${err instanceof Error ? err.message : String(err)}`);
		return 1;
	}
}

if (import.meta.main) {
	const stopRequested = new Promise<void>((resolve) => {
		for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => resolve());
	});
	const code = await main(process.argv.slice(2), {
		env: process.env,
		out: (line) => console.log(line),
		err: (line) => console.error(line),
		outIsTTY: Boolean(process.stdout.isTTY),
		errIsTTY: Boolean(process.stderr.isTTY),
		self: [process.execPath, import.meta.path],
		stopRequested
	});
	process.exit(code);
}
