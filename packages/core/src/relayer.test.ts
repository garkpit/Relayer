import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AssistantError } from './assistant.ts';
import { ManifestInvalidError, NotPairedError, RelayNotFoundError, SecretsMissingError, UnsupportedPlatformError } from './errors.ts';
import { auditPath, BeginPairingCommandRequestDto, CheckHealthQueryRequestDto, createRelayer, InstallServiceCommandRequestDto, ListPairedQueryRequestDto, ListRelaysQueryRequestDto, UninstallServiceCommandRequestDto, UnpairSenderCommandRequestDto, type Relayer } from './index.ts';
import { AlreadyRunningError, claimRunner, runnerPid } from './lock.ts';
import { runRelays } from './runner.ts';
import { FakeDriver, fakeLaunchctl, FakeRelay, testHome, validManifest, writeRelayFolder, type TestHome } from './testing/fixtures.ts';
import type { Launchctl } from './service.ts';

let home: TestHome;
let relay: FakeRelay;
let driver: FakeDriver;
let launchd: ReturnType<typeof fakeLaunchctl>;
let logs: { level: string; message: string; data?: Record<string, unknown> }[];
const OWNER = '111';
const STRANGER = '999';

async function make(extraEnv: Record<string, string> = { PIGEON_TOKEN: 'made-up-token' }, platform = 'darwin'): Promise<Relayer> {
	return createRelayer({
		env: { ...home.env, ...extraEnv },
		driver,
		importer: async () => ({ default: relay }),
		launchctl: launchd.run,
		platform,
		uid: 501,
		log: (level, _source, message, data) => logs.push({ level, message, ...(data ? { data } : {}) })
	});
}

async function audit(app: Relayer): Promise<{ action: string; outcome: string; error?: { code: string }; details: Record<string, unknown> }[]> {
	const text = await readFile(auditPath(app.paths), 'utf8').catch(() => '');
	return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Starts the message loop and returns the function that stops it. */
function start(app: Relayer): () => Promise<void> {
	const running = runRelays(app.host, app.mediator, { restartMs: 5 });
	return async () => {
		app.host.stop();
		await running;
	};
}

async function settle(): Promise<void> {
	await new Promise((r) => setTimeout(r, 40));
}

beforeEach(async () => {
	home = await testHome();
	relay = new FakeRelay();
	driver = new FakeDriver();
	launchd = fakeLaunchctl();
	logs = [];
	await writeRelayFolder(home.relaysDir, 'pigeon', validManifest());
});
afterEach(() => home.cleanup());

describe('messages', () => {
	test('an unpaired sender gets no answer, the assistant is never run, and the refusal is recorded', async () => {
		const app = await make();
		const stop = start(app);
		await relay.push(STRANGER, 'hello, who are you?');
		await settle();
		await stop();
		expect(relay.replies).toEqual([]);
		expect(driver.turns).toEqual([]);
		expect(logs.find((l) => l.message === 'message refused')?.data).toMatchObject({ senderId: STRANGER, why: 'not-paired' });
		const rows = await audit(app);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ action: 'message.handle', outcome: 'fail', error: { code: 'refused' }, details: { senderId: STRANGER } });
		// What was said is never written down.
		expect(JSON.stringify(rows)).not.toContain('who are you');
	});

	test('pairing, then a conversation that keeps its thread', async () => {
		const app = await make();
		const stop = start(app);
		const begun = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		expect(begun.instructions).toBe('Send the code to the pigeon.');

		await relay.push(STRANGER, 'let me in');
		await settle();
		expect(relay.replies).toEqual([]);

		await relay.push(OWNER, begun.code);
		await relay.repliesReach(1);
		expect(relay.replies[0]!.text).toStartWith('Paired.');
		expect(driver.turns).toEqual([]);

		await relay.push(OWNER, 'what is on today?');
		await relay.repliesReach(2);
		expect(relay.replies[1]).toMatchObject({ to: { conversation: `chat-${OWNER}`, inReplyTo: '3' }, text: 'you said: what is on today?' });
		// Every reply goes out under a line saying when it was sent.
		expect(relay.replies.map((r) => r.stamp).every((s) => s !== null && /^\[\w{3} \d{1,2} \w{3,4} \d{4}, \d\d:\d\d:\d\d \(UTC[+-]\d\d:\d\d\)\]$/.test(s))).toBe(true);
		// The assistant gets what was written under a line saying when it was sent; nothing else is changed.
		expect(driver.turns[0]).toMatchObject({ channelTitle: 'Pigeon', resumeSessionId: null });
		expect(driver.turns[0]!.text).toMatch(/^\[Sent \w+ \d+ \w+ \d{4} at \d\d:\d\d:\d\d \(UTC[+-]\d\d:\d\d, [\w\/+-]+\)\. No earlier message from this person is on record here\.\]\n\nwhat is on today\?$/);
		expect(relay.workingCalls).toBeGreaterThan(0);

		await relay.push(OWNER, 'and tomorrow?');
		await relay.repliesReach(3);
		expect(driver.turns[1]!.resumeSessionId).toBe('session-1');
		expect(driver.turns[1]!.text).toMatch(/\. Their previous message here was sent (less than a second|\d+ seconds?) earlier\. Your last reply here was sent (less than a second|\d+ seconds?) before this message\.\]\n\nand tomorrow\?$/);

		// The stranger is still refused after someone else has paired.
		await relay.push(STRANGER, 'me too?');
		await settle();
		await stop();
		expect(relay.replies).toHaveLength(3);
		const actions = (await audit(app)).map((r) => `${r.action}:${r.error?.code ?? r.outcome}`);
		expect(actions).toEqual(['pairing.begin:ok', 'pairing.attempt:pairing-wrong-code', 'message.handle:refused', 'pairing.attempt:ok', 'message.handle:ok', 'message.handle:ok', 'message.handle:ok', 'message.handle:refused']);
	});

	test('pairings and the conversation survive Relayer being stopped and started again', async () => {
		const first = await make();
		const stopFirst = start(first);
		const { code } = await first.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.push(OWNER, 'remember this');
		await relay.repliesReach(2);
		await stopFirst();

		relay = new FakeRelay();
		const second = await make();
		const stopSecond = start(second);
		await relay.push(OWNER, 'still there?');
		await relay.repliesReach(1);
		await stopSecond();
		expect(relay.replies[0]!.text).toBe('you said: still there?');
		expect(driver.turns.at(-1)!.resumeSessionId).toBe('session-1');
	});

	test('with the reply time line switched off in the settings, a reply is sent exactly as the assistant wrote it', async () => {
		await mkdir(home.env.RELAYER_HOME!, { recursive: true });
		await writeFile(join(home.env.RELAYER_HOME!, 'config.json'), JSON.stringify({ assistant: { replyTimestamps: false } }));
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.push(OWNER, 'plain please');
		await relay.repliesReach(2);
		await stop();
		expect(relay.replies.map((r) => r.stamp)).toEqual([null, null]);
		expect(relay.replies[1]!.text).toBe('you said: plain please');
	});

	test('/settings is answered by Relayer with a menu of buttons, a choice changes the setting at once, and the assistant never sees any of it', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.repliesReach(1);

		await relay.push(OWNER, '/settings');
		await relay.offersReach(1);
		// The buttons are the list: each shows a setting and its value. The text above is one line, with no second copy to mistake for buttons.
		expect(relay.offers[0]!.text).toBe('Settings for texted answers. Tap one to change it.');
		expect(relay.offers[0]!.choices.map((row) => row[0]!.label).slice(0, 3)).toEqual(['Model: your default', 'Thinking: your default', 'Desk hooks: on']);
		expect(relay.offers[0]!.choices.map((row) => row[0]!.send)).toEqual(['/settings model', '/settings effort', '/settings hooks', '/settings keepready', '/settings times', '/settings replytimes', '/settings startnote']);

		// Choosing a setting shows what it does and its choices; each choice is a command that comes back as a message.
		await relay.push(OWNER, '/settings hooks');
		await relay.offersReach(2);
		expect(relay.offers[1]!.text).toStartWith('Desk hooks: on\n\n');
		expect(relay.offers[1]!.choices.flat().map((c) => c.send)).toEqual(['/set hooks on', '/set hooks off', '/settings']);

		await relay.push(OWNER, '/set hooks off');
		await relay.offersReach(3);
		// After a choice the person stays on that setting, with the tick moved to what they chose.
		expect(relay.offers[2]!.text).toStartWith('Saved: Desk hooks is now off. Used from your next message.\n\nDesk hooks: off\n\n');
		expect(relay.offers[2]!.choices.flat().map((c) => c.label)).toEqual(['on', '✓ off', '‹ All settings']);
		await relay.push(OWNER, '/SET model Sonnet');
		await relay.offersReach(4);
		await relay.push(OWNER, '/set effort low');
		await relay.push(OWNER, '/set model default');
		await relay.offersReach(6);
		await stop();

		// Written to the settings file (so it survives a restart), in use straight away, and open runs were ended so the next one starts with it.
		expect(JSON.parse(await readFile(join(home.env.RELAYER_HOME!, 'config.json'), 'utf8'))).toEqual({ assistant: { hooks: false, effort: 'low' } });
		expect(app.config.assistant).toMatchObject({ hooks: false, effort: 'low' });
		expect(app.config.assistant.model).toBeUndefined();
		expect(driver.closes).toBeGreaterThanOrEqual(4);
		expect(driver.turns).toEqual([]);
		expect(relay.replies).toHaveLength(1);
		const changes = (await audit(app)).filter((r) => r.action === 'settings.change');
		expect(changes.map((r) => `${r.details.setting}=${r.details.value}:${r.outcome}`)).toEqual(['hooks=off:ok', 'model=Sonnet:ok', 'effort=low:ok', 'model=default:ok']);
		expect(changes.every((r) => r.details.senderId === OWNER)).toBe(true);
	});

	test('a wrong setting or choice changes nothing and says what the choices are; a Relay without buttons gets the menu as text', async () => {
		relay.offer = undefined;
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.push(OWNER, '/settings');
		await relay.push(OWNER, '/set model gpt');
		await relay.push(OWNER, '/set volume loud');
		await relay.push(OWNER, '/settings nonsense');
		await relay.push(OWNER, '/set model');
		await relay.push(OWNER, '/settings are a thing I wonder about');
		await relay.repliesReach(7);
		await stop();
		expect(relay.replies[1]!.text).toContain('Model: your default\n  change: /settings model');
		expect(relay.replies[2]!.text).toStartWith('"gpt" is not a choice for Model. The choices are: default, opus, sonnet, haiku.');
		expect(relay.replies[3]!.text).toStartWith('There is no setting called "volume".');
		expect(relay.replies[4]!.text).toStartWith('There is no setting called "nonsense".');
		expect(relay.replies[5]!.text).toStartWith('To change a setting send, for example, /set model sonnet.');
		// A sentence that only starts like a command is an ordinary message for the assistant.
		expect(relay.replies[6]!.text).toBe('you said: /settings are a thing I wonder about');
		expect(app.config.assistant.model).toBeUndefined();
		expect(await readFile(join(home.env.RELAYER_HOME!, 'config.json'), 'utf8').catch(() => 'no file')).toBe('no file');
	});

	test('someone who is not paired gets nothing back for a settings command, and nothing changes', async () => {
		const app = await make();
		const stop = start(app);
		await relay.push(STRANGER, '/settings');
		await relay.push(STRANGER, '/set hooks off');
		await settle();
		await stop();
		expect(relay.offers).toEqual([]);
		expect(relay.replies).toEqual([]);
		expect(app.config.assistant.hooks).toBe(true);
	});

	test('when the assistant has to start up first, a note with the current settings goes out before the answer; not when it is ready, and not when switched off', async () => {
		let ready = false;
		driver.isReady = () => ready;
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.push(OWNER, 'first');
		await relay.repliesReach(2);
		expect(relay.offers).toHaveLength(1);
		expect(relay.offers[0]!.text).toBe('Starting up, one moment.\nModel: your default · Thinking: your default · Desk hooks: on · Kept ready: 15 min · Time on your messages: on · Time on replies: on');
		expect(relay.offers[0]!.choices).toEqual([[{ label: 'Settings', send: '/settings new' }]]);
		ready = true;
		await relay.push(OWNER, 'second');
		await relay.repliesReach(3);
		expect(relay.offers).toHaveLength(1);
		ready = false;
		await relay.push(OWNER, '/set startnote off');
		await relay.offersReach(2);
		await relay.push(OWNER, 'third');
		await relay.repliesReach(4);
		await stop();
		expect(relay.offers).toHaveLength(2);
	});

	test('messages in one conversation are answered in the order they were sent', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		for (const word of ['one', 'two', 'three', 'four']) await relay.push(OWNER, word);
		await relay.repliesReach(5);
		await stop();
		expect(relay.replies.slice(1).map((r) => r.text)).toEqual(['you said: one', 'you said: two', 'you said: three', 'you said: four']);
	});

	test('when the assistant fails the sender is told plainly, and the failure is recorded', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		driver.fail = new AssistantError('timed-out', 'The assistant took longer than 300 seconds and was stopped.');
		await relay.push(OWNER, 'write me a novel');
		await relay.repliesReach(2);
		await stop();
		expect(relay.replies[1]!.text).toStartWith('Sorry, that took too long');
		expect((await audit(app)).at(-1)).toMatchObject({ action: 'message.handle', outcome: 'fail', error: { code: 'assistant-timed-out' } });
	});

	test('a conversation whose earlier run has gone starts afresh instead of failing', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.push(OWNER, 'first');
		await relay.repliesReach(2);
		const realAsk = driver.ask.bind(driver);
		driver.ask = async (turn) => {
			if (turn.resumeSessionId) throw new AssistantError('session-gone', 'gone');
			return realAsk(turn);
		};
		await relay.push(OWNER, 'second');
		await relay.repliesReach(3);
		await stop();
		expect(relay.replies[2]!.text).toBe('you said: second');
	});

	test('a listener that breaks is started again', async () => {
		const app = await make();
		let calls = 0;
		const realReceive = relay.receive.bind(relay);
		relay.receive = async (ctx, deliver) => {
			if (++calls === 1) throw new Error('the pigeon flew into a window');
			return realReceive(ctx, deliver);
		};
		const stop = start(app);
		await relay.push(STRANGER, 'ping');
		await settle();
		await stop();
		expect(calls).toBe(2);
		expect(logs.some((l) => l.message.startsWith('listener broke'))).toBe(true);
	});
});

describe('list, doctor and pairing commands', () => {
	test('list shows a Relay with its secrets (never their values) and a broken folder with what is wrong', async () => {
		await writeRelayFolder(home.relaysDir, 'broken', validManifest({ name: 'Bad Name' }));
		const app = await make();
		const res = await app.mediator.send(new ListRelaysQueryRequestDto());
		expect(res.relays).toHaveLength(2);
		const bad = res.relays.find((r) => !r.ok)!;
		expect(bad.ok === false && bad.problems[0]!.field).toBe('name');
		const good = res.relays.find((r) => r.ok)!;
		expect(good).toMatchObject({ name: 'pigeon', version: '0.1.0', transport: 'local', paired: 0, secrets: [{ name: 'PIGEON_TOKEN', present: true, source: 'environment' }] });
		expect(JSON.stringify(res)).not.toContain('made-up-token');
	});

	test('a secret is found in Relayer\'s own file before the LifeOS .env, and only declared names are handed over', async () => {
		await mkdir(home.env.RELAYER_HOME!, { recursive: true });
		await writeFile(join(home.env.RELAYER_HOME!, 'secrets.env'), '# mine\nPIGEON_TOKEN="from-relayer"\nOTHER_SECRET=nope\n');
		await writeFile(join(home.env.CLAUDE_CONFIG_DIR!, '.env'), 'PIGEON_TOKEN=from-lifeos\n');
		const app = await make({});
		const loaded = await app.host.load('pigeon');
		expect(loaded.ctx.secrets).toEqual({ PIGEON_TOKEN: 'from-relayer' });
	});

	test('doctor fails with the fix when a secret is missing, and passes on a set-up computer', async () => {
		const bare = await make({});
		const before = await bare.mediator.send(new CheckHealthQueryRequestDto());
		expect(before.ok).toBe(false);
		const missing = before.checks.find((c) => c.id === 'secrets:pigeon')!;
		expect(missing.status).toBe('fail');
		expect(missing.detail).toBe('Not set: PIGEON_TOKEN');
		expect(missing.fix).toContain(join(home.env.RELAYER_HOME!, 'secrets.env'));

		const app = await make();
		const unpaired = await app.mediator.send(new CheckHealthQueryRequestDto());
		expect(unpaired.checks.find((c) => c.id === 'paired:pigeon')).toMatchObject({ status: 'fail', fix: 'Run "relayer pair pigeon" and send the code it shows from your own account.' });

		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.repliesReach(1);
		await stop();
		const after = await (await make()).mediator.send(new CheckHealthQueryRequestDto());
		expect(after.ok).toBe(true);
		expect(after.checks.map((c) => `${c.id}:${c.status}`)).toEqual(['load:pigeon:ok', 'live:pigeon:ok', 'paired:pigeon:ok', 'assistant:ok', 'service:note']);
	});

	test('doctor says so when no Relay is installed', async () => {
		const empty = await testHome();
		try {
			const app = await createRelayer({ env: empty.env, driver, launchctl: launchd.run, platform: 'linux' });
			const res = await app.mediator.send(new CheckHealthQueryRequestDto());
			expect(res.ok).toBe(false);
			expect(res.checks[0]).toMatchObject({ id: 'relays', status: 'fail' });
		} finally {
			await empty.cleanup();
		}
	});

	test('errors name the fix: unknown Relay, broken manifest, missing secret, unknown sender', async () => {
		await writeRelayFolder(home.relaysDir, 'broken', '{ not json');
		const app = await make({});
		await expect(app.mediator.send(new BeginPairingCommandRequestDto('nope'))).rejects.toBeInstanceOf(RelayNotFoundError);
		await expect(app.host.load('broken')).rejects.toBeInstanceOf(ManifestInvalidError);
		await expect(app.mediator.send(new BeginPairingCommandRequestDto('pigeon'))).rejects.toBeInstanceOf(SecretsMissingError);
		await expect(app.mediator.send(new UnpairSenderCommandRequestDto('pigeon', OWNER))).rejects.toBeInstanceOf(NotPairedError);
	});

	test('unpair takes the pairing away', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('pigeon'));
		await relay.push(OWNER, code);
		await relay.repliesReach(1);
		expect((await app.mediator.send(new ListPairedQueryRequestDto('pigeon'))).paired.map((p) => p.id)).toEqual([OWNER]);
		expect(await app.mediator.send(new UnpairSenderCommandRequestDto('pigeon', OWNER))).toEqual({ relay: 'pigeon', senderId: OWNER, remaining: 0 });
		await relay.push(OWNER, 'hello again');
		await settle();
		await stop();
		expect(relay.replies).toHaveLength(1);
	});
});

describe('the background job', () => {
	test('install waits for a job that takes a moment to start, and says so if it never does', async () => {
		let prints = 0;
		let pauses = 0;
		const slow = (startsAfter: number): Launchctl => async (args) => {
			if (args[0] === 'print') return ++prints > startsAfter ? { code: 0, stdout: '\tstate = running\n\tpid = 77\n', stderr: '' } : { code: 0, stdout: '\tstate = spawn scheduled\n', stderr: '' };
			return { code: 0, stdout: '', stderr: '' };
		};
		const build = (launchctl: Launchctl) => createRelayer({ env: { ...home.env, PIGEON_TOKEN: 'made-up-token' }, driver, importer: async () => ({ default: relay }), launchctl, platform: 'darwin', uid: 501, pause: async () => void pauses++ });
		const request = () => new InstallServiceCommandRequestDto(['/opt/bin/bun', '/somewhere/main.ts', 'start']);
		expect(await (await build(slow(3))).mediator.send(request())).toMatchObject({ running: true, pid: 77 });
		expect(pauses).toBe(3);
		prints = 0;
		pauses = 0;
		expect(await (await build(slow(999))).mediator.send(request())).toMatchObject({ running: false });
		expect(pauses).toBe(10);
	});

	test('install writes the launchd file and starts the job; uninstall removes both', async () => {
		const app = await make({ PIGEON_TOKEN: 'made-up-token', PATH: '/opt/bin:/usr/bin' });
		const res = await app.mediator.send(new InstallServiceCommandRequestDto(['/opt/bin/bun', '/somewhere/main.ts', 'start']));
		expect(res).toMatchObject({ label: 'com.garkpit.relayer', running: true, pid: 4242 });
		const plist = await readFile(res.plistPath, 'utf8');
		expect(res.plistPath).toBe(join(home.env.HOME!, 'Library', 'LaunchAgents', 'com.garkpit.relayer.plist'));
		for (const part of ['<string>/opt/bin/bun</string>', '<string>/somewhere/main.ts</string>', '<string>start</string>', '<key>KeepAlive</key>\n\t<true/>', '<key>RunAtLoad</key>\n\t<true/>', '<key>PATH</key>\n\t\t<string>/opt/bin:/usr/bin</string>', `<string>${home.env.RELAYER_HOME}</string>`]) expect(plist).toContain(part);
		// No secret is ever written into the job file.
		expect(plist).not.toContain('made-up-token');
		expect(launchd.calls.map((c) => c[0])).toEqual(['bootout', 'bootstrap', 'print']);
		expect(launchd.calls[1]).toEqual(['bootstrap', 'gui/501', res.plistPath]);

		expect((await app.mediator.send(new UninstallServiceCommandRequestDto())).removed).toBe(true);
		expect(await Bun.file(res.plistPath).exists()).toBe(false);
		expect((await app.mediator.send(new UninstallServiceCommandRequestDto())).removed).toBe(false);
	});

	test('on a computer that is not a Mac it says so instead of trying', async () => {
		const app = await make(undefined, 'linux');
		await expect(app.mediator.send(new InstallServiceCommandRequestDto(['bun', 'main.ts', 'start']))).rejects.toBeInstanceOf(UnsupportedPlatformError);
	});

	test('only one copy of Relayer may listen at a time; a leftover file from a dead process is ignored', async () => {
		const app = await make();
		const release = await claimRunner(app.paths);
		expect(await runnerPid(app.paths)).toBe(process.pid);
		// Another process (this test's parent stands in for it) is refused while we hold the place.
		await expect(claimRunner(app.paths, process.ppid)).rejects.toBeInstanceOf(AlreadyRunningError);
		await release();
		expect(await runnerPid(app.paths)).toBeNull();
		await mkdir(join(app.paths.home, 'state'), { recursive: true });
		await writeFile(join(app.paths.home, 'state', 'runner.pid'), '2147483646\n');
		expect(await runnerPid(app.paths)).toBeNull();
		await (await claimRunner(app.paths))();
	});
});
