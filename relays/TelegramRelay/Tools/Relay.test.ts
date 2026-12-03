/**
 * The Telegram Relay from end to end, with no real Telegram and no real assistant: a local stand-in
 * for Telegram's Bot API, the real Relay, the real Relayer, the real "one Claude Code run per message"
 * driver, and a stand-in `claude` command.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BeginPairingCommandRequestDto, CheckHealthQueryRequestDto, createRelayer, ListRelaysQueryRequestDto, runRelays, splitReplyStamp, type Env, type Relayer } from '@garkpit/relayer-core';
import { splitText, TELEGRAM_MAX } from './SplitText.ts';
import { FakeTelegram } from './testing/FakeTelegram.ts';

const TOKEN = 'TEST:made-up-token';
const OWNER = 7001;
const STRANGER = 7999;
const relaysDir = join(import.meta.dir, '..', '..');
const fakeClaude = join(import.meta.dir, 'testing', 'fake-claude.ts');

let root: string;
let telegram: FakeTelegram;
let env: Env;
let logs: string[];

async function make(over: Record<string, string> = {}): Promise<Relayer> {
	return createRelayer({ env: { ...env, ...over }, platform: 'linux', log: (level, source, message, data) => logs.push(`${level} ${source} ${message} ${JSON.stringify(data ?? {})}`) });
}

function start(app: Relayer): () => Promise<void> {
	const running = runRelays(app.host, app.mediator, { restartMs: 20 });
	return async () => {
		app.host.stop();
		await running;
	};
}

async function claudeCalls(): Promise<{ args: string[]; text: string; cwd: string; stamp: string | null; pid: number; nth: number; hasApiKey: boolean; channel: string | null }[]> {
	const text = await readFile(join(root, 'claude-calls.jsonl'), 'utf8').catch(() => '');
	return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), 'relayer-telegram-'));
	telegram = new FakeTelegram(TOKEN).start();
	logs = [];
	await mkdir(join(root, 'home'), { recursive: true });
	await mkdir(join(root, 'claude'), { recursive: true });
	await writeFile(join(root, 'home', 'config.json'), JSON.stringify({ assistant: { command: fakeClaude, timeoutSeconds: 20, startNote: false } }));
	env = {
		HOME: join(root, 'user'),
		PATH: process.env.PATH,
		RELAYER_HOME: join(root, 'home'),
		CLAUDE_CONFIG_DIR: join(root, 'claude'),
		RELAYER_RELAY_DIRS: relaysDir,
		RELAYER_TELEGRAM_BOT_TOKEN: TOKEN,
		RELAYER_TELEGRAM_API_ROOT: telegram.apiRoot,
		FAKE_CLAUDE_LOG: join(root, 'claude-calls.jsonl'),
		// A key in the environment must not reach the assistant run, or every message would be billed to it.
		ANTHROPIC_API_KEY: 'sk-made-up'
	};
});
afterEach(async () => {
	await telegram.stop();
	await rm(root, { recursive: true, force: true });
});

/** What a sent message says once the time line Relayer puts at its top is taken off. */
const body = (text: string): string => splitReplyStamp(text).text;
const REPLY_STAMP = /^\[\w{3} \d{1,2} \w{3,4} \d{4}, \d\d:\d\d:\d\d \(UTC[+-]\d\d:\d\d\)\]$/;

describe('Telegram Relay, end to end', () => {
	test('pair, ask, get the answer; a stranger and a group chat get nothing', async () => {
		const app = await make();
		const stop = start(app);
		const begun = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		expect(begun.instructions).toBe('Open Telegram, find your bot @relayer_test_bot, and send it the code as a message.');

		telegram.userSays(STRANGER, 'hello bot');
		const codeMessage = telegram.userSays(OWNER, begun.code.toLowerCase(), 'Olive');
		await telegram.sentReach(1);
		expect(telegram.sent[0]).toMatchObject({ chat_id: String(OWNER), reply_to: codeMessage });
		expect(body(telegram.sent[0]!.text)).toStartWith('Paired.');

		telegram.groupSays(OWNER, 'in a group');
		const question = telegram.userSays(OWNER, 'what is the weather?', 'Olive');
		await telegram.sentReach(2);
		expect(telegram.sent[1]).toMatchObject({ chat_id: String(OWNER), reply_to: question });
		// Every reply starts with a line saying when it was sent, then a blank line, then exactly what the assistant wrote.
		const [stampLine, blank, ...rest] = telegram.sent[1]!.text.split('\n');
		expect(stampLine).toMatch(REPLY_STAMP);
		expect(blank).toBe('');
		expect(rest.join('\n')).toBe('new: what is the weather?');
		expect(telegram.typing).toContain(String(OWNER));

		// Telegram times a message to the whole second, so wait one out: the next message is then plainly after the reply.
		await new Promise((r) => setTimeout(r, 1100));
		telegram.userSays(OWNER, 'and tomorrow?', 'Olive');
		await telegram.sentReach(3);
		expect(body(telegram.sent[2]!.text)).toBe('continuing: and tomorrow?');

		telegram.userSays(STRANGER, 'let me in');
		await new Promise((r) => setTimeout(r, 150));
		await stop();

		// Nothing was ever sent to the stranger or the group, and the assistant never saw their words.
		expect(telegram.sent.every((m) => m.chat_id === String(OWNER))).toBe(true);
		const calls = await claudeCalls();
		expect(calls.map((c) => c.text)).toEqual(['what is the weather?', 'and tomorrow?']);
		expect(logs.filter((l) => l.includes('message refused')).length).toBe(2);

		// How the assistant was run: one run kept open for the conversation, so the second message went to the
		// same process; from the LifeOS folder, read-only tools, with the API key hidden and LifeOS told this is
		// not the desktop.
		const [first, second] = calls;
		expect(first!.args.slice(0, 6)).toEqual(['--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
		expect(first!.args.slice(6, 8)).toEqual(['--setting-sources', 'user']);
		expect(first!.args[first!.args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,WebSearch,WebFetch');
		expect(first!.args).toContain('--strict-mcp-config');
		expect(first!.args[first!.args.indexOf('--append-system-prompt') + 1]).toContain('over Telegram, through Relayer');
		const sessionId = first!.args[first!.args.indexOf('--session-id') + 1]!;
		expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
		expect([second!.pid, second!.nth]).toEqual([first!.pid, 2]);
		// Each message reached the assistant under a line saying when it was sent; the second says how long after the first.
		expect(first!.stamp).toMatch(/^\[Sent .*No earlier message from this person is on record here\.\]$/);
		expect(second!.stamp).toMatch(/Their previous message here was sent .* earlier\. Your last reply here was sent .* before this message\.\]$/);
		expect(first!.cwd.endsWith(join(root, 'claude').replace(/^\/private/, ''))).toBe(true);
		expect(first).toMatchObject({ hasApiKey: false, channel: 'headless' });
	}, 20_000);

	test('/settings shows buttons, a tap changes the message in place and the setting for the next run, and a start-up note comes first', async () => {
		await writeFile(join(root, 'home', 'config.json'), JSON.stringify({ assistant: { command: fakeClaude, timeoutSeconds: 20 } }));
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		telegram.userSays(OWNER, code);
		await telegram.sentReach(1);
		// The bot put /settings in the menu Telegram shows beside the message box.
		expect(telegram.commands.map((c) => c.command)).toEqual(['settings']);

		// The first message finds the assistant not started: a note with the settings and a Settings button, then the answer.
		telegram.userSays(OWNER, 'hello');
		await telegram.sentReach(3);
		expect(telegram.sent[1]!.text).toStartWith('Starting up, one moment.\nModel: your default');
		expect(telegram.sent[1]!.buttons).toEqual([['/settings new']]);
		expect(body(telegram.sent[2]!.text)).toBe('new: hello');

		telegram.userSays(OWNER, '/settings');
		await telegram.sentReach(4);
		const menu = telegram.sent[3]!;
		expect(menu.text).toBe('Settings for texted answers. Tap one to change it.');
		expect(menu.buttons[2]).toEqual(['/settings hooks']);

		// Tapping changes that same message; nothing new is sent.
		telegram.userTaps(OWNER, menu.message_id, '/settings hooks');
		await telegram.editsReach(1);
		expect(telegram.edits[0]).toMatchObject({ message_id: menu.message_id, buttons: [['/set hooks on', '/set hooks off'], ['/settings']] });
		telegram.userTaps(OWNER, menu.message_id, '/set hooks off');
		await telegram.editsReach(2);
		expect(telegram.edits[1]!.text).toStartWith('Saved: Desk hooks is now off.');
		expect(telegram.edits[1]!.buttons).toEqual([['/set hooks on', '/set hooks off'], ['/settings']]);
		expect(telegram.callbackAnswers).toBe(2);
		// The button on the start-up note opens the menu as a new message at the bottom, leaving the note as it was.
		telegram.userTaps(OWNER, telegram.sent[1]!.message_id, '/settings new');
		await telegram.sentReach(5);
		expect(telegram.sent[4]!.buttons[2]).toEqual(['/settings hooks']);
		expect(telegram.edits).toHaveLength(2);
		// A tap from someone who is not paired is refused like any other message from them.
		telegram.userTaps(STRANGER, menu.message_id, '/set hooks on');

		// The open run was ended, so the next message starts one with the new setting and carries on the same conversation.
		telegram.userSays(OWNER, 'again');
		await telegram.sentReach(7);
		await stop();
		expect(telegram.sent).toHaveLength(7);
		expect(telegram.sent[5]!.text).toContain('Desk hooks: off');
		expect(body(telegram.sent[6]!.text)).toBe('continuing: again');
		const calls = await claudeCalls();
		expect(calls[0]!.args).not.toContain('--settings');
		expect(calls[1]!.args[calls[1]!.args.indexOf('--settings') + 1]).toBe('{"disableAllHooks":true}');
		expect(calls[1]!.args).toContain('--resume');
		expect(calls[1]!.pid).not.toBe(calls[0]!.pid);
		expect(telegram.sent.every((m) => m.chat_id === String(OWNER))).toBe(true);
	}, 20_000);

	test('an answer is sent again when Telegram fails for a moment, and arrives once', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		telegram.userSays(OWNER, code);
		await telegram.sentReach(1);
		telegram.failSends = 1;
		telegram.userSays(OWNER, 'are you there?');
		await telegram.sentReach(2);
		await stop();
		expect(telegram.sent).toHaveLength(2);
		expect(body(telegram.sent[1]!.text)).toBe('new: are you there?');
		expect(logs.some((l) => l.includes('sending failed, trying again'))).toBe(true);
		expect(logs.some((l) => l.includes('message failed'))).toBe(false);
	}, 20_000);

	test('a send that hangs is given up on after a few seconds and tried again, so the answer still arrives', async () => {
		const { tuning } = await import('./Relay.ts');
		const usual = tuning.sendTimeoutMs;
		tuning.sendTimeoutMs = 200;
		try {
			const app = await make();
			const stop = start(app);
			const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
			telegram.userSays(OWNER, code);
			await telegram.sentReach(1);
			telegram.hangSends = 1;
			const asked = Date.now();
			telegram.userSays(OWNER, 'still there?');
			await telegram.sentReach(2);
			expect(Date.now() - asked).toBeLessThan(2_500);
			await stop();
			expect(body(telegram.sent[1]!.text)).toBe('new: still there?');
			expect(logs.some((l) => l.includes('sending failed, trying again'))).toBe(true);
		} finally {
			tuning.sendTimeoutMs = usual;
		}
	}, 20_000);

	test('a long answer arrives as several messages, none over Telegram\'s limit', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		telegram.userSays(OWNER, code);
		await telegram.sentReach(1);
		telegram.userSays(OWNER, 'long');
		await telegram.sentReach(4);
		await stop();
		const pieces = telegram.sent.slice(1);
		expect(pieces.every((p) => p.text.length <= TELEGRAM_MAX)).toBe(true);
		expect(body(pieces.map((p) => p.text).join(' ')).replace(/\s+/g, ' ')).toBe(`${'word '.repeat(1200)}${'more '.repeat(600)}`.trim());
		// Only the first piece quotes the question.
		expect(pieces.map((p) => p.reply_to !== null)).toEqual([true, false, false]);
	}, 20_000);

	test('after a stop and a fresh start the pairing still holds and messages are answered with no further steps', async () => {
		const first = await make();
		const stopFirst = start(first);
		const { code } = await first.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		telegram.userSays(OWNER, code);
		await telegram.sentReach(1);
		await stopFirst();

		// A message sent while nothing was listening is answered once Relayer is back.
		telegram.userSays(OWNER, 'sent while you were away');
		const second = await make();
		const stopSecond = start(second);
		await telegram.sentReach(2);
		await stopSecond();
		expect(body(telegram.sent[1]!.text)).toBe('new: sent while you were away');
	}, 20_000);

	test('when the assistant command fails, the sender is told and nothing else leaks', async () => {
		const app = await make();
		const stop = start(app);
		const { code } = await app.mediator.send(new BeginPairingCommandRequestDto('telegram'));
		telegram.userSays(OWNER, code);
		await telegram.sentReach(1);
		telegram.userSays(OWNER, 'crash');
		await telegram.sentReach(2);
		await stop();
		expect(body(telegram.sent[1]!.text)).toBe('Sorry, something went wrong while I was working on that. Run "relayer doctor" on the computer to see why.');
		expect(logs.some((l) => l.includes('message failed') && l.includes('assistant-failed'))).toBe(true);
	}, 20_000);
});

describe('Telegram Relay, checks', () => {
	test('list and doctor see it; doctor reaches the stand-in service', async () => {
		const app = await make();
		const listed = await app.mediator.send(new ListRelaysQueryRequestDto());
		expect(listed.relays.find((r) => r.ok && r.name === 'telegram')).toMatchObject({ name: 'telegram', version: '0.1.0', transport: 'long-poll', network: ['api.telegram.org'] });
		const health = await app.mediator.send(new CheckHealthQueryRequestDto());
		expect(health.checks.find((c) => c.id === 'live:telegram')).toMatchObject({ status: 'ok', detail: 'reaches Telegram as @relayer_test_bot' });
		expect(health.checks.find((c) => c.id === 'assistant')).toMatchObject({ status: 'ok', detail: 'Claude Code 0.0.0 (stand-in Claude Code)' });
		// Nobody is paired yet, so it is not healthy.
		expect(health.ok).toBe(false);
	});

	test('doctor explains a rejected token without printing it, and a bot that has a webhook', async () => {
		telegram.rejectToken = true;
		let health = await (await make()).mediator.send(new CheckHealthQueryRequestDto());
		const rejected = health.checks.find((c) => c.id === 'live:telegram')!;
		expect(rejected.status).toBe('fail');
		expect(rejected.detail).toBe('Telegram rejected the bot token. Copy it again from @BotFather into RELAYER_TELEGRAM_BOT_TOKEN.');
		expect(JSON.stringify(health)).not.toContain(TOKEN);

		telegram.rejectToken = false;
		telegram.webhookUrl = 'https://example.com/hook';
		health = await (await make()).mediator.send(new CheckHealthQueryRequestDto());
		expect(health.checks.find((c) => c.id === 'live:telegram')!.detail).toContain('has a webhook set');
	});

	test('doctor fails clearly when the token is not set at all', async () => {
		const app = await make({ RELAYER_TELEGRAM_BOT_TOKEN: '' });
		const health = await app.mediator.send(new CheckHealthQueryRequestDto());
		expect(health.ok).toBe(false);
		expect(health.checks.find((c) => c.id === 'secrets:telegram')).toMatchObject({ status: 'fail', detail: 'Not set: RELAYER_TELEGRAM_BOT_TOKEN' });
	});
});

describe('splitting long text', () => {
	test('short text is one piece; empty text is none', () => {
		expect(splitText('hello')).toEqual(['hello']);
		expect(splitText('   ')).toEqual([]);
	});

	test('breaks at a blank line when there is one, else a line end, else a space', () => {
		expect(splitText(`${'a'.repeat(30)}\n\n${'b'.repeat(30)}`, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
		expect(splitText(`${'a'.repeat(30)}\n${'b'.repeat(30)}`, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
		expect(splitText(`${'a'.repeat(30)} ${'b'.repeat(30)}`, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
	});

	test('a single unbroken run is cut at the limit, never through an emoji, and nothing is lost', () => {
		expect(splitText('x'.repeat(100), 40).map((p) => p.length)).toEqual([40, 40, 20]);
		const emoji = '🙂'.repeat(50);
		const pieces = splitText(emoji, 41);
		expect(pieces.join('')).toBe(emoji);
		expect(pieces.every((p) => p.length <= 41 && !/[\uD800-\uDBFF]$/.test(p))).toBe(true);
	});
});
